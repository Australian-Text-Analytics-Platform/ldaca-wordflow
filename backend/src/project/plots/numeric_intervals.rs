use super::*;
use bigdecimal::{BigDecimal, ToPrimitive};
use duckdb::arrow::{
    array::{Array, ArrayRef, BooleanArray, Int64Array, RecordBatch, StringArray, StringBuilder},
    datatypes::DataType,
};
use duckdb::vscalar::{ArrowFunctionSignature, VArrowScalar};
use std::sync::Arc;

pub(in crate::project) fn register(conn: &Connection) -> Result<()> {
    conn.register_scalar_function::<Bucket>("wordflow_decimal_bucket")?;
    conn.register_scalar_function::<Boundary>("wordflow_decimal_boundary")?;
    Ok(())
}

type ScalarResult<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn number(value: &str) -> ScalarResult<BigDecimal> {
    if value.len() <= 400 {
        let value: BigDecimal = value.parse()?;
        if (-400..=400).contains(&value.fractional_digit_count()) {
            return Ok(value);
        }
    }
    Err("Numeric interval value is outside the supported range".into())
}

#[derive(Default)]
struct Interval<'a> {
    text: Option<(&'a str, &'a str)>,
    width: BigDecimal,
    origin: BigDecimal,
}

impl<'a> Interval<'a> {
    // A projection passes the same settings for every row in a batch.
    fn update(&mut self, width: &'a str, origin: &'a str) -> ScalarResult<()> {
        if self.text != Some((width, origin)) {
            self.width = number(width)?;
            if self.width <= 0 {
                return Err("Interval width must be positive".into());
            }
            self.origin = number(origin)?;
            self.text = Some((width, origin));
        }
        Ok(())
    }
}

fn column<T: Array + 'static>(input: &RecordBatch, index: usize) -> ScalarResult<&T> {
    input
        .column(index)
        .as_any()
        .downcast_ref::<T>()
        .ok_or_else(|| "Unexpected numeric interval argument type".into())
}

struct Bucket;
impl VArrowScalar for Bucket {
    type State = ();
    fn signatures() -> Vec<ArrowFunctionSignature> {
        vec![ArrowFunctionSignature::exact(
            vec![DataType::Utf8, DataType::Utf8, DataType::Utf8],
            DataType::Int64,
        )]
    }
    fn invoke(_: &(), input: RecordBatch) -> ScalarResult<ArrayRef> {
        let mut interval = Interval::default();
        let indices = column::<StringArray>(&input, 0)?
            .iter()
            .zip(
                column::<StringArray>(&input, 1)?
                    .iter()
                    .zip(column::<StringArray>(&input, 2)?.iter()),
            )
            .map(|(value, (width, origin))| {
                let (Some(value), Some(width), Some(origin)) = (value, width, origin) else {
                    return Ok(None);
                };
                interval.update(width, origin)?;
                let delta = number(value)? - &interval.origin;
                let scale = delta
                    .fractional_digit_count()
                    .max(interval.width.fractional_digit_count());
                let (delta, _) = delta.with_scale(scale).into_bigint_and_scale();
                let (width, _) = interval.width.with_scale(scale).into_bigint_and_scale();
                let mut bucket = &delta / &width;
                if delta % &width < Default::default() {
                    bucket -= 1;
                }
                bucket
                    .to_i64()
                    .map(Some)
                    .ok_or_else(|| "The interval width is too small for these values".into())
            })
            .collect::<ScalarResult<Vec<_>>>()?;
        Ok(Arc::new(Int64Array::from(indices)))
    }
}

struct Boundary;
impl VArrowScalar for Boundary {
    type State = ();
    fn signatures() -> Vec<ArrowFunctionSignature> {
        vec![ArrowFunctionSignature::exact(
            vec![
                DataType::Int64,
                DataType::Utf8,
                DataType::Utf8,
                DataType::Boolean,
            ],
            DataType::Utf8,
        )]
    }
    fn invoke(_: &(), input: RecordBatch) -> ScalarResult<ArrayRef> {
        let mut result = StringBuilder::new();
        let mut interval = Interval::default();
        let buckets = column::<Int64Array>(&input, 0)?;
        let upper = column::<BooleanArray>(&input, 3)?;
        for ((bucket, upper), (width, origin)) in buckets.iter().zip(upper.iter()).zip(
            column::<StringArray>(&input, 1)?
                .iter()
                .zip(column::<StringArray>(&input, 2)?.iter()),
        ) {
            if let (Some(bucket), Some(upper), Some(width), Some(origin)) =
                (bucket, upper, width, origin)
            {
                interval.update(width, origin)?;
                let index = i128::from(bucket) + i128::from(upper);
                let boundary = &interval.origin + &interval.width * BigDecimal::from(index);
                result.append_value(boundary.normalized().to_plain_string());
            } else {
                result.append_null();
            }
        }
        Ok(Arc::new(result.finish()))
    }
}
