import ReactMarkdown from "react-markdown";

/** Render application-generated facts and qualitative explanations, without raw HTML. */
export function ChatMessage({ content }: { content: string }) {
  return <ReactMarkdown skipHtml components={{ img: () => null }}>{content}</ReactMarkdown>;
}
