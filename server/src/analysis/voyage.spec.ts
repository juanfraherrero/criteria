import { EmbeddingError, VoyageEmbedder } from './voyage.js';

describe('VoyageEmbedder', () => {
  it('sends the texts with the key and returns the vectors in order', async () => {
    let body:
      { input: string[]; model: string; input_type: string } | undefined;
    let auth: string | null = null;
    const fake = (async (_url: string, init?: RequestInit) => {
      body = JSON.parse(init?.body as string);
      auth = new Headers(init?.headers).get('authorization');
      return new Response(
        JSON.stringify({
          data: [
            { index: 1, embedding: [2] },
            { index: 0, embedding: [1] },
          ],
        }),
      );
    }) as unknown as typeof fetch;
    const vectors = await new VoyageEmbedder('key', fake).embed(
      ['a', 'b'],
      'query',
    );
    expect(vectors).toEqual([[1], [2]]);
    expect(body).toEqual({
      input: ['a', 'b'],
      model: 'voyage-4-lite',
      input_type: 'query',
    });
    expect(auth).toBe('Bearer key');
  });

  it('fails on an error status', async () => {
    const fake = (async () =>
      new Response('{}', { status: 429 })) as unknown as typeof fetch;
    await expect(
      new VoyageEmbedder('key', fake).embed(['a'], 'document'),
    ).rejects.toThrow(new EmbeddingError('Voyage embeddings: 429'));
  });
});
