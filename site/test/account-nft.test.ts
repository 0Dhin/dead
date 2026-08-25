import { describe, expect, it } from 'vitest'
import { flattenTraits, nftsFromDasItems, schizodioTrueIndex } from '../account/nft'

describe('Schizodio DAS parse (Axe\'s shape)', () => {
  it('reads name, mint, image and attributes as traits', () => {
    const nfts = nftsFromDasItems([
      {
        id: 'Mint111',
        content: {
          json_uri: 'https://schizod.io/69.json',
          metadata: {
            name: 'Schizodio #70',
            attributes: [
              { trait_type: 'Body', value: 'Snowflake' },
              { trait_type: 'Hat', value: 'Crown' },
            ],
          },
          links: { image: 'https://img/69.png' },
        },
      },
    ])
    expect(nfts).toHaveLength(1)
    expect(nfts[0].mint).toBe('Mint111')
    expect(nfts[0].tokenIndex).toBe(69)
    expect(nfts[0].name).toBe('Schizodio #69')
    expect(nfts[0].traits).toEqual({ Body: 'Snowflake', Hat: 'Crown' })
  })

  it('flattens unique traits across several tokens', () => {
    const nfts = nftsFromDasItems([
      { id: 'a', content: { metadata: { attributes: [{ trait_type: 'Body', value: 'Snowflake' }] } } },
      { id: 'b', content: { metadata: { attributes: [{ trait_type: 'Body', value: 'Snowflake' }, { trait_type: 'Eyes', value: 'Laser' }] } } },
    ])
    expect(flattenTraits(nfts)).toEqual([
      { type: 'Body', value: 'Snowflake' },
      { type: 'Eyes', value: 'Laser' },
    ])
  })
})

describe('token numbering', () => {
  it('treats a 1-based marketplace name as 0-based when the json file agrees', () => {
    expect(schizodioTrueIndex({ name: 'Schizodio #70', jsonUri: 'https://x/69.json' })).toBe(69)
  })
})
