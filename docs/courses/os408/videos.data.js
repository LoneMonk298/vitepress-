import fs from 'node:fs'
import path from 'node:path'

const COLS = ['key', 'bv', 'ch', 'node', 'title', 'note']

function resolveFile() {
  const candidates = [
    path.join(process.cwd(), 'docs', 'courses', 'os408', 'videos.tsv'),
    path.join(process.cwd(), 'courses', 'os408', 'videos.tsv'),
  ]
  return candidates.find((f) => fs.existsSync(f))
}

export default {
  watch: ['./courses/os408/videos.tsv', './docs/courses/os408/videos.tsv'],
  load() {
    const file = resolveFile()
    if (!file) return []
    const lines = fs.readFileSync(file, 'utf-8').split(/\r?\n/)
    const items = []
    for (const raw of lines) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const cells = line.split('\t').map((s) => s.trim())
      if (cells[0] === 'key') continue
      const item = {}
      COLS.forEach((col, i) => {
        item[col] = cells[i] || ''
      })
      if (!item.key || !/^BV/.test(item.bv)) continue
      items.push(item)
    }
    return items
  },
}
