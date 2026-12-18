import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { command } from "./model";
export const transfer = defineRpc({
  name: "transfer",
  input: command,
  output: z.unknown(),
});
