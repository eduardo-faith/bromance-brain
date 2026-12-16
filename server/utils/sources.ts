export interface ChatSource {
  episodeNumber: number
  episodeTitle: string
  startTime: string
  endTime: string
}

export interface RelatedEpisode {
  episodeNumber: number
  episodeTitle: string
  reason: string
}

export interface ParsedAnswer {
  text: string
  sources: ChatSource[]
  relatedEpisodes: RelatedEpisode[]
}

/** Parse the deterministic "Quellen: …" footer line into structured sources. */
function parseSourcesFooter(footer: string): ChatSource[] {
  const sources: ChatSource[] = []
  // Timestamp optional: transcript hits carry "…, 00:22:32-00:23:06",
  // shownote hits have none (startTime/endTime stay empty).
  const entryRe = /Folge\s+(\d+)\s*\("([^"]*)"\)(?:,\s*(\S+)\s*-\s*(\S+))?/g
  let m: RegExpExecArray | null
  while ((m = entryRe.exec(footer)) !== null) {
    sources.push({
      episodeNumber: Number(m[1]),
      episodeTitle: m[2] ?? '',
      startTime: m[3] ?? '',
      endTime: m[4] ?? '',
    })
  }
  return sources
}

/** Parse the "Empfehlungen: [{n,t,r}]" JSON footer line into related episodes. */
function parseRelatedFooter(footer: string): RelatedEpisode[] {
  try {
    const arr = JSON.parse(footer.trim())
    if (!Array.isArray(arr)) return []
    return arr
      .filter((x) => x && typeof x.n === 'number')
      .map((x) => ({
        episodeNumber: x.n,
        episodeTitle: String(x.t ?? ''),
        reason: String(x.r ?? ''),
      }))
  } catch {
    return []
  }
}

/**
 * Split the deterministic footer the n8n workflow (node 6a) appends off the
 * answer body. Two footer lines may be present, in any order:
 *   Quellen: Folge 4 ("…"), 00:22:32-00:23:06 | Folge 1 ("…")
 *   Empfehlungen: [{"n":230,"t":"…","r":"…"}]
 * We consume them (plus blank lines) from the end, leaving a clean answer
 * body; sources and related episodes render as their own UI below the text.
 */
export function parseAnswer(raw: string): ParsedAnswer {
  const lines = raw.split('\n')
  let sources: ChatSource[] = []
  let relatedEpisodes: RelatedEpisode[] = []

  let end = lines.length
  while (end > 0) {
    const line = lines[end - 1] ?? ''
    if (line.trim() === '') {
      end--
      continue
    }
    const q = /^\s*Quellen:\s*(.*)$/i.exec(line)
    const e = /^\s*Empfehlungen:\s*(.*)$/i.exec(line)
    if (q) {
      sources = parseSourcesFooter(q[1] ?? '')
      end--
      continue
    }
    if (e) {
      relatedEpisodes = parseRelatedFooter(e[1] ?? '')
      end--
      continue
    }
    break
  }

  return { text: lines.slice(0, end).join('\n').trim(), sources, relatedEpisodes }
}
