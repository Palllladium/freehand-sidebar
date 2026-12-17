export function diffHunks(section: string) {
  const before: string[] = [];
  const after: string[] = [];
  let inHunk = false;
  for (const line of section.split('\n')) {
    if (line.startsWith('@@ ')) {
      if (inHunk) { before.push(''); after.push(''); }
      before.push(line);
      after.push(line);
      inHunk = true;
    } else if (inHunk) {
      if (line.startsWith('-')) before.push(line.slice(1));
      else if (line.startsWith('+')) after.push(line.slice(1));
      else if (line.startsWith(' ')) { before.push(line.slice(1)); after.push(line.slice(1)); }
    }
  }
  return inHunk ? { before: before.join('\n'), after: after.join('\n') } : undefined;
}
