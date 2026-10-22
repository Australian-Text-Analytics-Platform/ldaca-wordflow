//! Native topic-modeling pipeline.
//!
//! One uniform path handles short and long text:
//! 1. `segmentation` creates non-overlapping, token-budgeted source spans.
//! 2. `embedding` produces sentence embeddings for those spans.
//! 3. `reduce` maps embeddings to an adaptive clustering space with PaCMAP.
//! 4. `cluster` assigns HDBSCAN Topics and explicit `-1` outliers.
//! 5. `ctfidf` labels each real Topic from its assigned source spans.
//! 6. `rollup` reports per-document source-character coverage.
//!
//! Corpora without enough density evidence return an explicit no-topic result;
//! the pipeline never fabricates a cluster to keep the result non-empty.

#[cfg(feature = "topic-modeling")]
mod cluster;
#[cfg(feature = "topic-modeling")]
mod ctfidf;
use crate::embedding;

#[cfg(feature = "topic-modeling")]
pub mod projection;
#[cfg(feature = "topic-modeling")]
mod reduce;
mod retained;
#[cfg(feature = "topic-modeling")]
mod rollup;
#[cfg(feature = "cache")]
pub use retained::adjust_with_progress_in;
pub use retained::{Adjustment, RetainedStages};
#[cfg(feature = "topic-modeling")]
pub mod segmentation;

#[cfg(feature = "cache")]
use std::path::PathBuf;

#[cfg(feature = "topic-modeling")]
use anyhow::{Context, Result};
#[cfg(feature = "topic-modeling")]
use serde::{Deserialize, Serialize};

#[cfg(feature = "topic-modeling")]
#[cfg(feature = "cache")]
use crate::embedding_cache::{get_or_insert_embeddings_in, CacheScope};
#[cfg(feature = "topic-modeling")]
use crate::tokenizer::PLAIN_WORDS_EN_MODEL_ID;
#[cfg(feature = "topic-modeling")]
pub use cluster::TopicSizeLimit;
#[cfg(feature = "topic-modeling")]
pub use ctfidf::RepresentativeWord;
#[cfg(feature = "topic-modeling")]
use segmentation::SegmentationConfig;

/// ORT inference batch size for Topic Segments.
#[cfg(feature = "topic-modeling")]
const TOPIC_EMBEDDING_BATCH_SIZE: usize = 32;

/// Supported controls for one topic-modeling run.
#[cfg(feature = "topic-modeling")]
#[derive(Debug, Clone)]
pub struct RunConfig {
    pub embedder_repo_id: Option<String>,
    #[cfg(feature = "cache")]
    pub embedding_cache_path: Option<PathBuf>,
    pub segmentation: SegmentationConfig,
    pub seed: u64,
    pub min_cluster_size: usize,
    pub topic_size_limit: TopicSizeLimit,
    pub vectorizer_model_id: Option<String>,
    pub lowercase: bool,
}

/// One Topic for the bubble chart and Topic table.
#[cfg(feature = "topic-modeling")]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopicInfo {
    pub id: i32,
    pub representative_words: Vec<RepresentativeWord>,
    pub x: f32,
    pub y: f32,
}

/// One document's source-character Topic coverage and dominant Topic.
#[cfg(feature = "topic-modeling")]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocumentResult {
    pub doc_index: usize,
    pub dominant_topic: i32,
    /// `(topic_id, coverage)` pairs summing to one over owned Topic Segment
    /// characters. HDBSCAN outlier `-1` remains explicit.
    pub topic_coverage: Vec<(i32, f32)>,
}

/// Full pipeline output with independent document and topic results.
#[cfg(feature = "topic-modeling")]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopicModelingResult {
    pub topics: Vec<TopicInfo>,
    pub documents: Vec<DocumentResult>,
    pub n_segments: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_topic_size: Option<usize>,
    #[serde(skip)]
    pub projection_context: Option<Vec<u8>>,
    /// Host-owned non-embedding stage outputs for downstream adjustments.
    #[serde(skip)]
    pub retained_stages: Option<RetainedStages>,
}

#[cfg(feature = "topic-modeling")]
fn encode_topic_embedding_batches(
    texts: &[String],
    mut encode_batch: impl FnMut(&[String]) -> Result<Vec<Vec<f32>>>,
    mut progress: impl FnMut(usize, usize) -> Result<()>,
) -> Result<Vec<Vec<f32>>> {
    let mut vectors = Vec::with_capacity(texts.len());
    progress(0, texts.len())?;
    for batch in texts.chunks(TOPIC_EMBEDDING_BATCH_SIZE) {
        let encoded = encode_batch(batch)?;
        if encoded.len() != batch.len() {
            anyhow::bail!(
                "topic embedding batch encoder returned {} vectors for {} texts",
                encoded.len(),
                batch.len()
            );
        }
        vectors.extend(encoded);
        progress(vectors.len(), texts.len())?;
    }
    Ok(vectors)
}

/// Run the full pipeline on `documents`.
#[cfg(feature = "topic-modeling")]
pub fn run(documents: &[&str], cfg: &RunConfig) -> Result<TopicModelingResult> {
    run_with_progress(documents, cfg, &mut |_, _| Ok(()))
}

/// Run with host-owned cancellation and stage progress. Reduction and clustering
/// are indivisible library calls; cancellation is checked immediately afterward.
pub fn run_with_progress(
    documents: &[&str],
    cfg: &RunConfig,
    progress: &mut impl FnMut(&str, Option<f64>) -> Result<()>,
) -> Result<TopicModelingResult> {
    run_with_progress_in(documents, cfg, None, progress)
}
/// Run using explicit host model caches.
pub fn run_with_progress_in(
    documents: &[&str],
    cfg: &RunConfig,
    assets: Option<&crate::model_assets::ModelAssets>,
    progress: &mut impl FnMut(&str, Option<f64>) -> Result<()>,
) -> Result<TopicModelingResult> {
    progress("Preparing embedding model", None)?;
    anyhow::ensure!(
        cfg.min_cluster_size >= 2,
        "min_cluster_size must be at least 2"
    );
    anyhow::ensure!(
        cfg.segmentation.max_tokens > 0,
        "max_tokens must be positive"
    );
    let embedder = embedding::ensure_embedder_in(cfg.embedder_repo_id.as_deref(), assets)?;
    if cfg.segmentation.max_tokens > embedder.max_length() {
        anyhow::bail!(
            "segmentation max_tokens {} exceeds model {} maximum length {}",
            cfg.segmentation.max_tokens,
            embedder.model_id(),
            embedder.max_length()
        );
    }

    let segments = segmentation::segment_documents_with_progress(
        documents,
        &embedder.sizing_tokenizer(),
        &cfg.segmentation,
        &mut |done, total| {
            progress(
                "Segmenting documents",
                Some(done as f64 / total.max(1) as f64),
            )
        },
    )?;
    // Reduction requires three points. Keep short nonempty segments and retain
    // this explicit no-topic result when there is insufficient density evidence.
    if segments.len() < 3 {
        return Ok(no_topic_result(
            documents.len(),
            &segments
                .iter()
                .map(|segment| segment.doc_index)
                .collect::<Vec<_>>(),
            &segments
                .iter()
                .map(|segment| segment.owned_character_count)
                .collect::<Vec<_>>(),
        ));
    }

    // Cache and ONNX APIs own strings, so source spans are materialized exactly
    // once at that boundary and reused for c-TF-IDF.
    let texts = segments
        .iter()
        .map(|segment| {
            segment
                .text(documents[segment.doc_index])
                .map(str::to_owned)
        })
        .collect::<Result<Vec<_>>>()?;
    progress("Embedding segments", Some(0.0))?;
    let mut encode = |texts: &[String]| {
        encode_topic_embedding_batches(
            texts,
            |batch| embedder.encode(batch),
            |done, total| {
                progress(
                    "Embedding segments",
                    Some(done as f64 / total.max(1) as f64),
                )
            },
        )
    };
    #[cfg(feature = "cache")]
    let embeddings = if let Some(path) = cfg.embedding_cache_path.as_deref() {
        get_or_insert_embeddings_in(
            path,
            CacheScope {
                model_id: embedder.model_id(),
                fingerprint: embedder.cache_fingerprint(),
                provider_id: embedder.provider_id(),
            },
            &texts,
            assets.map(|assets| assets.temporary.as_path()),
            &mut encode,
        )?
    } else {
        encode(&texts)?
            .into_iter()
            .map(std::sync::Arc::new)
            .collect()
    };
    #[cfg(not(feature = "cache"))]
    let embeddings: Vec<_> = encode(&texts)?
        .into_iter()
        .map(std::sync::Arc::new)
        .collect();
    progress("Embedding segments", Some(1.0))?;

    let embedding_width = embeddings
        .first()
        .map(|embedding| embedding.len())
        .context("topic embedder returned no vectors")?;
    let reduce_dims = 5usize.min(embedding_width).min(segments.len());
    if reduce_dims < 2 {
        anyhow::bail!("topic embeddings do not have enough usable dimensions");
    }
    progress("Reducing embeddings", None)?;
    let reduced = reduce::reduce(&embeddings, reduce_dims, cfg.seed)?;
    let stages = RetainedStages::new(
        segments,
        reduced,
        cfg,
        embedder.model_id(),
        embedder.cache_fingerprint(),
        embedder.provider_id(),
    );
    retained::finish(documents, stages, &embeddings, true, assets, progress)
}

#[cfg(feature = "topic-modeling")]
fn no_topic_result(
    document_count: usize,
    segment_doc_indices: &[usize],
    segment_weights: &[usize],
) -> TopicModelingResult {
    let labels = vec![cluster::OUTLIER_LABEL; segment_doc_indices.len()];
    let documents = rollup::rollup(
        document_count,
        segment_doc_indices,
        &labels,
        segment_weights,
    )
    .into_iter()
    .enumerate()
    .map(|(doc_index, topics)| DocumentResult {
        doc_index,
        dominant_topic: topics.dominant_topic,
        topic_coverage: topics
            .topic_coverage
            .into_iter()
            .map(|entry| (entry.topic_id, entry.coverage))
            .collect(),
    })
    .collect();
    TopicModelingResult {
        topics: Vec::new(),
        documents,
        n_segments: segment_doc_indices.len(),
        max_topic_size: None,
        projection_context: None,
        retained_stages: None,
    }
}

#[cfg(all(test, feature = "topic-modeling"))]
mod tests {
    use super::*;

    #[test]
    fn host_can_cancel_before_model_loading() {
        let cfg = RunConfig {
            embedder_repo_id: None,
            #[cfg(feature = "cache")]
            embedding_cache_path: None,
            segmentation: SegmentationConfig::default(),
            seed: 0,
            min_cluster_size: 10,
            topic_size_limit: TopicSizeLimit::Uncapped,
            vectorizer_model_id: None,
            lowercase: true,
        };
        let error = run_with_progress(&["not sent to a model"], &cfg, &mut |_, _| {
            anyhow::bail!("cancelled by host")
        })
        .unwrap_err();
        assert_eq!(error.to_string(), "cancelled by host");
    }

    #[test]
    fn topic_embedding_batches_are_bounded_and_ordered() -> Result<()> {
        let texts = (0..70)
            .map(|index| format!("text-{index}"))
            .collect::<Vec<_>>();
        let mut batch_lengths = Vec::new();
        let mut completed = Vec::new();

        let vectors = encode_topic_embedding_batches(
            &texts,
            |batch| {
                batch_lengths.push(batch.len());
                batch
                    .iter()
                    .map(|text| {
                        let value = text
                            .strip_prefix("text-")
                            .context("test text prefix")?
                            .parse::<f32>()
                            .context("test text index parse")?;
                        Ok(vec![value])
                    })
                    .collect()
            },
            |done, total| {
                completed.push((done, total));
                Ok(())
            },
        )?;

        assert_eq!(batch_lengths, vec![32, 32, 6]);
        assert_eq!(completed, vec![(0, 70), (32, 70), (64, 70), (70, 70)]);
        assert_eq!(
            vectors,
            (0..70).map(|index| vec![index as f32]).collect::<Vec<_>>()
        );
        Ok(())
    }

    #[test]
    fn embedding_progress_cancellation_stops_before_the_next_batch() {
        let texts = vec!["text".to_owned(); 70];
        let mut batches = 0;
        let error = encode_topic_embedding_batches(
            &texts,
            |batch| {
                batches += 1;
                Ok(vec![vec![1.0]; batch.len()])
            },
            |done, _| {
                anyhow::ensure!(done < 32, "cancelled by host");
                Ok(())
            },
        )
        .unwrap_err();
        assert_eq!(error.to_string(), "cancelled by host");
        assert_eq!(batches, 1);
    }

    #[test]
    fn failed_embedding_batches_do_not_advance_progress() {
        let texts = vec!["text".to_owned(); 70];
        for wrong_count in [false, true] {
            let mut completed = Vec::new();
            let result = encode_topic_embedding_batches(
                &texts,
                |batch| {
                    if wrong_count {
                        Ok(vec![vec![1.0]; batch.len() - 1])
                    } else {
                        anyhow::bail!("inference failed")
                    }
                },
                |done, total| {
                    completed.push((done, total));
                    Ok(())
                },
            );
            assert!(result.is_err());
            assert_eq!(completed, vec![(0, 70)]);
        }
    }

    #[test]
    fn insufficient_evidence_is_explicitly_all_outlier() {
        let result = no_topic_result(2, &[0], &[4]);
        assert!(result.topics.is_empty());
        assert!(result.projection_context.is_none());
        assert_eq!(result.documents[0].dominant_topic, cluster::OUTLIER_LABEL);
        assert_eq!(
            result.documents[0].topic_coverage,
            vec![(cluster::OUTLIER_LABEL, 1.0)]
        );
        assert!(result.documents[1].topic_coverage.is_empty());
    }
}
