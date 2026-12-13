import { describe, expect, it } from 'vitest'
import { ancestorsOf, buildDocTree } from './tree'

const doc = (id: string, title: string, parentId: string | null = null) => ({ id, title, parentId })
const shape = (nodes: ReturnType<typeof buildDocTree<ReturnType<typeof doc>>>): unknown =>
  nodes.map(node => node.children.length ? [node.doc.title, shape(node.children)] : node.doc.title)

describe('buildDocTree', () => {
  it('puts children under their parents, each level ordered by title', () => {
    const docs = [doc('c', 'charlie', 'a'), doc('b', 'Bravo'), doc('a', 'alpha'), doc('d', 'Delta', 'a'), doc('e', 'echo', 'd')]

    expect(shape(buildDocTree(docs))).toEqual([['alpha', ['charlie', ['Delta', ['echo']]]], 'Bravo'])
  })

  it('shows a document whose parent isn\'t in the list at the top level', () => {
    expect(shape(buildDocTree([doc('x', 'Orphan', 'gone'), doc('a', 'Alpha')]))).toEqual(['Alpha', 'Orphan'])
  })

  it('never loops on a cycle', () => {
    expect(shape(buildDocTree([doc('a', 'A', 'b'), doc('b', 'B', 'a')]))).toEqual([])
  })
})

describe('ancestorsOf', () => {
  it('lists the ancestors from the top down, stopping at a missing one or a cycle', () => {
    const docs = [doc('a', 'A'), doc('b', 'B', 'a'), doc('c', 'C', 'b'), doc('x', 'X', 'gone'), doc('p', 'P', 'q'), doc('q', 'Q', 'p')]

    expect(ancestorsOf(docs, 'c').map(d => d.id)).toEqual(['a', 'b'])
    expect(ancestorsOf(docs, 'a')).toEqual([])
    expect(ancestorsOf(docs, 'x')).toEqual([])
    expect(ancestorsOf(docs, 'p').map(d => d.id)).toEqual(['q'])
  })
})
