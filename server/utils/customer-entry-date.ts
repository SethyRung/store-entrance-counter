import { z } from "zod";

export const customerEntryDate = z.iso.date().refine((date) => date >= "0001-01-01");
