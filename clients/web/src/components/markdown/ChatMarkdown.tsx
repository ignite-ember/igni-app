/**
 * Markdown as the agent's replies render it: repaired, then every fence
 * routed by its kind. Shared by the agent's replies and the messages an
 * extension posts, so both are rendered and sanitised alike.
 */

import type { ReactNode } from "react";
import type { Components } from "react-markdown";

import { MermaidBlock } from "@ignite-ember/ui-react";
import { PhoneDiagram, usePhoneLayout } from "../../mobile";
import { CodeBlock, MarkdownBlock, PreformattedBlock } from "./CodeBlock";
import { FencedBlock, type FenceKind } from "./fencedBlock";
import { MarkdownRepair } from "./markdownRepair";
import { PlainMarkdown } from "./PlainMarkdown";

type FenceRenderer = (props: { block: FencedBlock; children?: ReactNode }) => ReactNode;

/** A diagram; on a phone, one that opens over the screen to be read. */
function Diagram({ source }: { source: string }) {
  const phone = usePhoneLayout();
  const drawn = <MermaidBlock source={source} />;
  return phone ? <PhoneDiagram>{drawn}</PhoneDiagram> : drawn;
}

const FENCE_RENDERERS: Readonly<Record<FenceKind, FenceRenderer>> = {
  mermaid: ({ block }) => <Diagram source={block.source} />,
  preformatted: ({ block }) => <PreformattedBlock block={block} />,
  markdown: ({ block }) => <MarkdownBlock source={block.source} />,
  code: ({ children }) => <CodeBlock>{children}</CodeBlock>,
};

/** ``components.pre``: the fence inside, by its kind. */
function MarkdownPre({ children }: { children?: ReactNode }) {
  const block = FencedBlock.fromChildren(children);
  if (!block) return <CodeBlock>{children}</CodeBlock>;
  const Render = FENCE_RENDERERS[block.kind];
  return <Render block={block}>{children}</Render>;
}

const ASSISTANT_MD_COMPONENTS: Components = { pre: MarkdownPre };

export function ChatMarkdown({ text }: { text: string }) {
  return (
    <PlainMarkdown text={MarkdownRepair.standard.apply(text)} components={ASSISTANT_MD_COMPONENTS} />
  );
}
