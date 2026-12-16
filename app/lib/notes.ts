import { z } from "zod";

export const MAX_NOTE_LENGTH = 2000;

/** A Note body is plain text: trimmed, capped, never rendered as Markdown. */
export const noteBodySchema = z
  .string()
  .trim()
  .max(
    MAX_NOTE_LENGTH,
    `Note must be ${MAX_NOTE_LENGTH} characters or fewer. It has not been saved.`
  );
