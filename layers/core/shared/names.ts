/**
 * What makes two names "the same" for uniqueness and lookups: case is ignored in every
 * script (SQLite's lower() only folds ASCII), and equivalent Unicode spellings match
 * (precomposed vs combining accents, fullwidth letters). Accents still count, so
 * "Equipe" and "Équipe" stay different. Not locale-aware on purpose: the same name must
 * give the same key on every server.
 */
export function nameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().normalize('NFKC').trim()
}
