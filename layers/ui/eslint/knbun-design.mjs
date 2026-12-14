// knbun's design lint (see .agents/skills/knbun-design): raw design values and UI wording.
// Runs in Node under ESLint only; app code never imports it. Vue templates arrive already
// parsed by the Nuxt ESLint config (vue-eslint-parser), so no parser is loaded here.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const VOCABULARY_FILE = fileURLToPath(new URL('../../../.agents/skills/knbun-design/vocabulary.md', import.meta.url))

const HEX = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])/gi

// A CSS declaration still open before the hex (`border: 1px solid `), with a lowercase property name.
const OPEN_DECLARATION = /(?:^|[;{\s])[a-z-]+\s*:[^;:]*$/
// Inside a CSS function's arguments (`linear-gradient(`, `rgb(0 0 0, `).
const OPEN_FUNCTION = /[a-z-]\([^()]*$/

/**
 * True when the text holds a hex colour: the whole string, a hex right after `[ , : = " '`, or one
 * inside a CSS declaration or function (`border: 1px solid #fff`, `linear-gradient(#fff, #000)`).
 * Prose such as "Issue #123", "Note: see #123" or "Closes (#123)" is not a colour.
 */
export function hasHexColour(text) {
  for (const match of text.matchAll(HEX)) {
    const before = text.slice(0, match.index)
    const previous = before.at(-1)
    if (previous === undefined || '[,:="\''.includes(previous) || OPEN_FUNCTION.test(before)
      || (/\s/.test(previous) && OPEN_DECLARATION.test(before))) {
      return true
    }
  }
  return false
}

const ARBITRARY_COLOUR = /[\w-]-\[(?:#|(?:rgba?|hsla?|lch|oklch|lab|oklab|hwb)\()/i

const TRANSITIONS = new Set(['transition', 'transition-colors', 'transition-opacity', 'transition-transform', 'transition-all'])
const TOKEN_DURATION = /^duration-\(--kn-dur-(?:quick|surface|fade)\)$/
const OFF_TOKEN_MOTION = /^(?:duration-\[|ease-\[|duration-\d+$|duration-\(|ease-(?!snappy$))/
// A class token: lowercase utilities, variants, arbitrary values and the `!` important marker.
const CLASS_TOKEN = /^!?[a-z0-9_\-:/.[\]()%#,'"=&>*@+]+!?$/

/** The utility of a class token without its variants (`hover:`, `[&:hover]:`) or important marker. */
function utility(token) {
  let depth = 0
  let start = 0
  for (let i = 0; i < token.length; i++) {
    const char = token[i]
    if (char === '[' || char === '(') {
      depth++
    } else if (char === ']' || char === ')') {
      depth--
    } else if (char === ':' && depth === 0) {
      start = i + 1
    }
  }
  return token.slice(start).replace(/^!|!$/g, '')
}

/**
 * True when a class string animates without the motion tokens (S4 of the ui-polish plan).
 * Only strings made of class tokens with at least one hyphenated utility count, so prose
 * ("smooth transition") and CSS property names (`'transition'`) are not checked.
 */
export function offTokenMotion(text) {
  const tokens = text.trim().split(/\s+/)
  if (!tokens.every(token => CLASS_TOKEN.test(token)) || !tokens.some(token => token.includes('-'))) {
    return false
  }
  const classes = tokens.map(utility)
  if (classes.some(name => OFF_TOKEN_MOTION.test(name) && !TOKEN_DURATION.test(name))) {
    return true
  }
  return classes.some(name => TRANSITIONS.has(name))
    && !(classes.some(name => TOKEN_DURATION.test(name)) && classes.includes('ease-snappy'))
}

const WORDING_ATTRIBUTES = new Set(['label', 'title', 'description', 'placeholder', 'aria-label', 'text', 'suffix'])
const WORDING_PROPERTIES = new Set(['label', 'description', 'title', 'text', 'message', 'suffix', 'placeholder', 'disabledReason'])

/** Parses the "Never say | Say" table of vocabulary.md into `{ never, say }` rows. */
export function parseVocabulary(markdown) {
  const rows = markdown.split('\n')
    .filter(line => line.trim().startsWith('|'))
    .map(line => line.split('|').slice(1, -1).map(cell => cell.trim()))
    .filter(cells => cells.length >= 2 && !/^-+$/.test(cells[0]) && cells[0].toLowerCase() !== 'never say')
    .map(([never, say]) => ({ never, say }))
  if (rows.length === 0) {
    throw new Error('knbun-design: no rows in the vocabulary table (.agents/skills/knbun-design/vocabulary.md)')
  }
  return rows
}

let fileVocabulary
const vocabularyFromFile = () => (fileVocabulary ??= parseVocabulary(readFileSync(VOCABULARY_FILE, 'utf8')))

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const termPattern = term => new RegExp(`(?<![\\w-])${term.split(/\s+/).map(escape).join('\\s+')}(?![\\w-])`, 'i')

/** The comment that waives a node: `// <tag>: …` on the line above, or `<!-- <tag>: … -->` right before its element. */
function waived(context, node, tag) {
  const { sourceCode } = context
  const isWaiver = comment => comment.value.trim().startsWith(`${tag}:`)
  const line = node.loc.start.line
  if (sourceCode.getAllComments().some(comment => isWaiver(comment) && comment.loc.end.line === line - 1)) {
    return true
  }
  let element = node.parent
  while (element && element.type !== 'VElement') {
    element = element.parent
  }
  const comments = sourceCode.ast.templateBody?.comments ?? []
  return !!element && comments.some(comment =>
    isWaiver(comment)
    && comment.range[1] <= element.range[0]
    && sourceCode.text.slice(comment.range[1], element.range[0]).trim() === '')
}

/** Both visitors: plain for scripts, plus the template body in `.vue` files. */
function visit(context, handlers) {
  const services = context.sourceCode.parserServices
  if (services?.defineTemplateBodyVisitor) {
    return services.defineTemplateBodyVisitor(handlers.template, handlers.script)
  }
  return handlers.script
}

/** The string pieces under `node`, not descending into nested properties (they are visited themselves). */
function strings(node, out = []) {
  if (!node || typeof node.type !== 'string') {
    return out
  }
  if (node.type === 'Literal' && typeof node.value === 'string') {
    out.push({ node, text: node.value })
  } else if (node.type === 'TemplateElement') {
    out.push({ node, text: node.value.cooked ?? node.value.raw })
  } else if (node.type !== 'Property') {
    for (const [key, value] of Object.entries(node)) {
      if (key === 'parent' || key === 'loc' || key === 'range') {
        continue
      }
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child && typeof child === 'object') {
          strings(child, out)
        }
      }
    }
  }
  return out
}

const propertyName = property =>
  property.key?.type === 'Identifier' ? property.key.name : typeof property.key?.value === 'string' ? property.key.value : undefined

const noRawDesignValues = {
  meta: {
    type: 'problem',
    docs: { description: 'Use design tokens instead of raw colours in app code' },
    schema: [],
    messages: {
      token: 'Use a token from layers/ui/app/assets/css/main.css',
      motion: 'Use duration-(--kn-dur-quick|surface|fade) and ease-snappy'
    }
  },
  create(context) {
    const check = (node, text) => {
      const messageId = hasHexColour(text) || ARBITRARY_COLOUR.test(text) ? 'token' : offTokenMotion(text) ? 'motion' : undefined
      if (messageId && !waived(context, node, 'design')) {
        context.report({ node, messageId })
      }
    }
    const literal = (node) => {
      if (typeof node.value === 'string') {
        check(node, node.value)
      }
    }
    const templateElement = node => check(node, node.value.cooked ?? node.value.raw)
    return visit(context, {
      script: { Literal: literal, TemplateElement: templateElement },
      template: { VLiteral: node => check(node, node.value), Literal: literal, TemplateElement: templateElement }
    })
  }
}

const vocabulary = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Use the words of .agents/skills/knbun-design/vocabulary.md in UI wording' },
    schema: [],
    messages: { say: 'Say {{say}}' }
  },
  create(context) {
    const table = (context.settings?.knbunVocabulary ?? vocabularyFromFile()).map(row => ({ ...row, pattern: termPattern(row.never) }))
    const check = (node, text) => {
      const hit = table.find(row => row.pattern.test(text))
      if (hit && !waived(context, node, 'vocabulary')) {
        context.report({ node, messageId: 'say', data: { say: hit.say, never: hit.never } })
      }
    }
    const property = (node) => {
      if (WORDING_PROPERTIES.has(propertyName(node))) {
        strings(node.value).forEach(({ node: piece, text }) => check(piece, text))
      }
    }
    return visit(context, {
      script: { Property: property },
      template: {
        Property: property,
        VText: node => check(node, node.value),
        VAttribute(node) {
          if (!node.directive) {
            if (WORDING_ATTRIBUTES.has(node.key.name) && node.value) {
              check(node.value, node.value.value)
            }
          } else if (node.key.name.name === 'bind' && WORDING_ATTRIBUTES.has(node.key.argument?.name) && node.value?.expression) {
            strings(node.value.expression).forEach(({ node: piece, text }) => check(piece, text))
          }
        }
      }
    })
  }
}

export default {
  meta: { name: 'knbun-design' },
  rules: { 'no-raw-design-values': noRawDesignValues, 'vocabulary': vocabulary }
}
