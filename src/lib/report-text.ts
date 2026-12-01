/** Wrap long words too, keeping every character inside a report column. */
export function wrapReportText(text: string, measure: (text: string) => number, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && measure(`${line} ${word}`) <= width) line += ` ${word}`;
    else {
      if (line) lines.push(line);
      line = "";
      for (const char of word) {
        if (line && measure(line + char) > width) { lines.push(line); line = ""; }
        line += char;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}
