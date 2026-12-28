import type { MarkedExtension, Tokens } from "marked";
import { blockChatMath, chatMathBlockInterrupts, chatMathBlockStart, chatMathStart, inlineChatMath } from "./chat-math";

export interface MathToken extends Tokens.Generic {
  type: "blockMath" | "inlineMath";
  text: string;
  display: boolean;
}

export const chatMathMarked: MarkedExtension = {
  tokenizer: {
    lheading(source) {
      const heading = this.rules.block.lheading.exec(source);
      return heading && chatMathBlockInterrupts(source, heading[0].length) ? undefined : false;
    },
  },
  extensions: [
    {
      name: "blockMath",
      level: "block",
      start: chatMathBlockStart,
      tokenizer(source): MathToken | undefined {
        const math = blockChatMath(source);
        if (math) return { type: "blockMath", raw: math.raw, text: math.tex, display: true };
      },
    },
    {
      name: "inlineMath",
      level: "inline",
      start: chatMathStart,
      tokenizer(source): MathToken | undefined {
        const math = inlineChatMath(source);
        if (math) return { type: "inlineMath", raw: math.raw, text: math.tex, display: math.display };
      },
    },
  ],
};
