export interface ChatSource {
  episodeNumber: number
  episodeTitle: string
  startTime: string
  endTime: string
}

export interface ParsedAnswer {
  text: string
  sources: ChatSource[]
}

/**
 * Split the deterministic "Quellen: ..." footer appended by the n8n workflow
 * (node 6a) off the answer body and parse it into structured sources.
 *
 * The footer looks like:
 *   Quellen: Folge 4 ("Babys und schlafen in der Nacht"), 00:22:32-00:23:06 | Folge 1 ("Die Geburt"), 00:50:35-00:51:12
 *
 * The LLM itself no longer writes sources into the prose (prompt was adjusted),
 * so the remaining body is clean and the sources render only as UI badges.
 */
export function parseAnswer(raw: string): ParsedAnswer {
  const lines = raw.split('\n')

  // Find the last non-empty line; it carries the sources when present.
  let idx = lines.length - 1
  while (idx >= 0 && lines[idx].trim() === '') idx--

  if (idx < 0 || !/^\s*Quellen:\s*/i.test(lines[idx])) {
    return { text: raw.trim(), sources: [] }
  }

  const footer = lines[idx].replace(/^\s*Quellen:\s*/i, '')
  const sources: ChatSource[] = []
  // Timestamp is optional: transcript hits carry "…, 00:22:32-00:23:06",
  // shownote hits have no timestamp (startTime/endTime stay empty).
  const entryRe = /Folge\s+(\d+)\s*\("([^"]*)"\)(?:,\s*(\S+)\s*-\s*(\S+))?/g

  for (const part of footer.split('|')) {
    const m = entryRe.exec(part)
    entryRe.lastIndex = 0
    if (m) {
      sources.push({
        episodeNumber: Number(m[1]),
        episodeTitle: m[2] ?? '',
        startTime: m[3] ?? '',
        endTime: m[4] ?? '',
      })
    }
  }

  const text = lines.slice(0, idx).join('\n').trim()
  return { text, sources }
}
