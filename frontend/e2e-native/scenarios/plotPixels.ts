import type { ChainablePromiseElement } from 'webdriverio';

/** Count active series and require a painted series. Coincident lines may occlude one another. */
export async function visibleTrendsSeries(results: ChainablePromiseElement): Promise<number> {
  return results.execute(element => {
    const canvas = element.querySelector('[data-testid="plot-chart"] canvas');
    if (!(canvas instanceof HTMLCanvasElement)) return 0;
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const series = [...element.querySelectorAll('button[aria-pressed="true"] span[style]')];
    const painted = series.some(span => {
      const color = getComputedStyle(span).backgroundColor.match(/\d+/g)!.map(Number);
      for (let y = Math.floor(height * 0.1); y < height * 0.65; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (pixels[i + 3]! > 100 && color.slice(0, 3).every((value, channel) => Math.abs(pixels[i + channel]! - value) < 10)) return true;
        }
      }
      return false;
    });
    if (!painted) throw new Error('No Trends series painted on the Canvas');
    return series.length;
  }) as Promise<number>;
}
