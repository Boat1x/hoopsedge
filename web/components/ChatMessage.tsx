import ReactMarkdown from "react-markdown";
import remarkGfm from 'remark-gfm';

/** Render application-generated facts and qualitative explanations, without raw HTML. */
export function ChatMessage({ content }: { content: string }) {
  return <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{ img: () => null, a: ({href,children}) => <a href={href} rel="noopener noreferrer">{children}</a> }}>{content}</ReactMarkdown>;
}
