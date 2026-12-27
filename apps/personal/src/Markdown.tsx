import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly";
import remarkCjkStrike from "remark-cjk-friendly-gfm-strikethrough/parseOnly";
import {
  createContext,
  isValidElement,
  memo,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { Check, Copy } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";

function CodeBlock({ children }: { children?: React.ReactNode }) {
  useI18n();
  const [copied, setCopied] = useState(false);
  const code = useRef<HTMLPreElement>(null);
  const language = isValidElement<{ className?: string }>(children)
    ? children.props.className?.match(/(?:^|\s)language-([^\s]+)/)?.[1]
    : undefined;
  return (
    <div className="code-block">
      <div className="code-header">
        <span className="code-language" data-testid="im-code-language">{language || t("contacts.avatar.code")}</span>
        <button
          type="button"
          className="code-copy"
          data-testid="im-code-copy"
          aria-label={copied ? t("chatmedia.markdown.code.copied") : t("chatmedia.markdown.code.copy")}
          onClick={async () => {
            const text = code.current?.textContent ?? "";
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? t("social.share.copied") : t("social.share.copy")}
        </button>
      </div>
      <pre ref={code} tabIndex={0} data-testid="im-code-content">{children}</pre>
    </div>
  );
}

const SourceContext = createContext<((id: string) => void) | undefined>(
  undefined,
);

function SourceLink({
  children,
  href,
  node: _node,
  ...props
}: ComponentProps<"a"> & { node?: unknown }) {
  const onSource = useContext(SourceContext);
  if (!href?.startsWith("#"))
    return (
      <a {...props} href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    );
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        event.preventDefault();
        let id = href.slice(1);
        try {
          id = decodeURIComponent(id);
        } catch {
          /* A malformed fragment remains inert source text. */
        }
        if (id.startsWith("source-") && onSource) onSource(id.slice(7));
        else
          event.currentTarget
            .closest(".prose")
            ?.querySelector(`#${CSS.escape(id)}`)
            ?.scrollIntoView({ block: "nearest" });
      }}
    >
      {children}
    </a>
  );
}

function TableBlock({ children }: { children?: React.ReactNode }) {
  useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const check = () =>
      setOverflow(element.scrollWidth > element.clientWidth + 1);
    const observer = new ResizeObserver(check);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    check();
    return () => observer.disconnect();
  }, [children]);
  return (
    <div className="table-block">
      <div
        ref={ref}
        className="table-scroll"
        data-testid="markdown-table-scroll"
        tabIndex={overflow ? 0 : undefined}
        role={overflow ? "region" : undefined}
        aria-label={overflow ? t("chatmedia.markdown.table.scrollable") : undefined}
      >
        <table>{children}</table>
      </div>
      {overflow && (
        <p className="table-hint">{t("chatmedia.markdown.table.hint")}</p>
      )}
    </div>
  );
}

function ImageLink({ alt, src }: ComponentProps<"img">) {
  useI18n();
  return (
    <a href={src} target="_blank" rel="noreferrer noopener">
      {alt || t("chatmedia.markdown.image.view")}{t("chatmedia.markdown.image.external")}
    </a>
  );
}

// A picture without its own text still needs a name that reads in every language.
function ImageFallback({ alt }: ComponentProps<"img">) {
  useI18n();
  return <>{alt || t("webworkspace.preview.image")}</>;
}

const markdownComponents = {
  a: SourceLink,
  table: TableBlock,
  pre: CodeBlock,
  img: ImageLink,
};
const unlinkMarkdownComponents = {
  ...markdownComponents,
  a: ({ children }: ComponentProps<"a">) => <>{children}</>,
  img: ImageFallback,
};

const remarkPlugins = [remarkGfm, remarkCjkFriendly, remarkCjkStrike];

function PreviewBlock({ children }: { children?: React.ReactNode }) {
  return <>{children}{" "}</>;
}

const previewComponents = {
  p: PreviewBlock,
  h1: PreviewBlock,
  h2: PreviewBlock,
  h3: PreviewBlock,
  h4: PreviewBlock,
  h5: PreviewBlock,
  h6: PreviewBlock,
  li: PreviewBlock,
  th: PreviewBlock,
  td: PreviewBlock,
  img: ImageFallback,
  br: () => <> </>,
  hr: () => <> </>,
};

// A preview lives inside the chat button: keep inline emphasis, but no links,
// fetched images, controls or block layout. Block boundaries become spaces.
export const MarkdownPreview = memo(function MarkdownPreview({ text }: { text: string }) {
  return <span data-testid="im-chat-preview"><Markdown
    remarkPlugins={remarkPlugins}
    components={previewComponents}
    allowedElements={["strong", "em", "del", "code", ...Object.keys(previewComponents)]}
    unwrapDisallowed
    skipHtml
  >{text}</Markdown></span>;
});

// The source callback can change with the conversation. Keep it in context
// outside the parser so typing and other runs do not re-parse history.
const MarkdownBody = memo(function MarkdownBody({ text, disableLinks }: { text: string; disableLinks: boolean }) {
  return <Markdown remarkPlugins={remarkPlugins}
    components={disableLinks ? unlinkMarkdownComponents : markdownComponents}>{text}</Markdown>;
});

// Raw HTML stays disabled. URLs use react-markdown's safe default transform.
// https://github.com/remarkjs/react-markdown#security
export function RichText({
  text,
  reading = false,
  disableLinks = false,
  onSource,
}: {
  text: string;
  reading?: boolean;
  disableLinks?: boolean;
  onSource?: (id: string) => void;
}) {
  return (
    <SourceContext.Provider value={onSource}>
      <div className={`prose${reading ? " prose-reading" : ""}`}>
        <MarkdownBody text={text} disableLinks={disableLinks} />
      </div>
    </SourceContext.Provider>
  );
}
