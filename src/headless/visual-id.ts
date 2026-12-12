import { z } from "zod";
export const visualId = z.string().regex(/^[a-f0-9]{64}$/);
