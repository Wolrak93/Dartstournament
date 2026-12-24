/** Text for a failed request; fetch() rejects with a TypeError if it gets no answer. */
export const errorText = (err: unknown): string =>
  err instanceof Error && !(err instanceof TypeError)
    ? err.message
    : 'Keine Verbindung. Bitte versuche es noch einmal.'
