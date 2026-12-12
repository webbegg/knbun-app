/**
 * What makes two names "the same" for uniqueness and lookups: case is ignored in every
 * script (SQLite's lower() only folds ASCII), and equivalent Unicode spellings match
 * (precomposed vs combining accents, fullwidth letters). Accents still count, so
 * "Equipe" and "Équipe" stay different. Not locale-aware on purpose: the same name must
 * give the same key on every server.
 *
 * Known edges: NFKC also folds compatibility forms, so "x²" matches "x2" and "Ⅱ" matches
 * "II"; lowercasing is not full case folding, so "Straße" and "STRASSE" stay different.
 * Changing this rule needs a migration that recomputes every name_key.
 */
export function nameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().normalize('NFKC').trim()
}
