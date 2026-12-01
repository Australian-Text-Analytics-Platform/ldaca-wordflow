import { wrapFigureText } from '../common/figureText';

interface ReliabilityImage {
  title: string;
  notes: string[];
  rows: [annotation: string, comparison: string, count: string][];
}

export function reliabilityImage({ title, notes, rows }: ReliabilityImage) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const styles = getComputedStyle(document.documentElement);
  const foreground = styles.getPropertyValue('--vscode-foreground').trim();
  const border = styles.getPropertyValue('--vscode-panel-border').trim();
  const titleElement = document.createElementNS(ns, 'title');
  titleElement.textContent = title;
  svg.append(titleElement);
  const text = (content: string, x: number, y: number, bold = false) => {
    const node = document.createElementNS(ns, 'text');
    node.setAttribute('x', String(x));
    node.setAttribute('y', String(y));
    node.setAttribute('fill', foreground);
    node.setAttribute('font-family', 'sans-serif');
    node.setAttribute('font-size', '14');
    if (bold) node.setAttribute('font-weight', 'bold');
    node.textContent = content;
    svg.append(node);
  };
  const width = 672;
  let y = 28;
  for (const [index, paragraph] of [title, ...notes].entries()) {
    for (const line of wrapFigureText(paragraph, 78)) {
      text(line, 20, y, index === 0);
      y += 20;
    }
    y += 5;
  }
  for (const [index, row] of (
    [['Annotation', 'Compare To', 'Count'], ...rows] as [string, string, string][]
  ).entries()) {
    const cells = row.map((value, column) => wrapFigureText(value, column === 2 ? 12 : 29));
    for (const [column, lines] of cells.entries()) {
      for (const [line, value] of lines.entries()) {
        text(value, [20, 286, 552][column]!, y + line * 19, index === 0);
      }
    }
    y += Math.max(...cells.map((lines) => lines.length)) * 19 + 8;
    const rule = document.createElementNS(ns, 'path');
    rule.setAttribute('d', `M 20 ${y - 21} H ${width - 20}`);
    rule.setAttribute('stroke', border);
    svg.append(rule);
  }
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(y));
  svg.setAttribute('viewBox', `0 0 ${width} ${y}`);
  return svg;
}
