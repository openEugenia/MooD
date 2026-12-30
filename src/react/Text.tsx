/**
 * Markdown of a node, without raw HTML. Its links to other nodes move the graph. Pictures from
 * another site are only links: loading them would tell that site who reads the page, and a text
 * written by an AI could use their address to send out what it has read.
 */
import { useEffect, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Node } from "../node.ts";
import { isExternalUrl, resolveLinkTarget } from "../text/links.ts";
import { joinPath } from "../text/paths.ts";
import { useMood } from "./context.ts";

export function Text({ of, children }: { of: Node; children: string }) {
  const file = joinPath(of.path, "index.md");
  const components: Components = {
    a: ({ href = "", children }) => (
      <TextLink file={file} url={href}>
        {children}
      </TextLink>
    ),
    img: ({ src, alt = "" }) => <Picture file={file} url={String(src ?? "")} alt={alt} />,
  };
  return (
    <div className="mood-text">
      <Markdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </Markdown>
    </div>
  );
}

function TextLink({ file, url, children }: { file: string; url: string; children: ReactNode }) {
  const { repository } = useMood();
  if (isExternalUrl(url))
    return (
      <a href={url} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  const target = resolveLinkTarget(file, url);
  const node = target && repository.at(target.path);
  return node ? <NodeLink to={node}>{children}</NodeLink> : <span>{children}</span>;
}

/** A link that moves the graph to a node. */
export function NodeLink({ to, children }: { to: Node; children?: ReactNode }) {
  const { graph, follow } = useMood();
  return (
    <a
      href={`#/${graph.addressOf(to)}`}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        event.stopPropagation();
        follow(to);
      }}
    >
      {children ?? to.title}
    </a>
  );
}

const TYPES: Record<string, string> = { svg: "image/svg+xml", jpg: "image/jpeg" };

function Picture({ file, url, alt }: { file: string; url: string; alt: string }) {
  const { repository } = useMood();
  const [source, setSource] = useState<string>();
  const path = resolveLinkTarget(file, url)?.path;
  useEffect(() => {
    if (path === undefined) return;
    let object: string | undefined;
    let left = false;
    const extension = path.split(".").at(-1)!.toLowerCase();
    repository.readBytes(path).then(
      (bytes) => {
        if (!bytes || left) return;
        const type = TYPES[extension] ?? `image/${extension}`;
        object = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
        setSource(object);
      },
      () => undefined, // its description is shown
    );
    return () => {
      left = true;
      if (object) URL.revokeObjectURL(object);
    };
  }, [repository, path]);
  if (path === undefined && isExternalUrl(url))
    return (
      <a href={url} target="_blank" rel="noopener noreferrer">
        {alt || url}
      </a>
    );
  return source ? <img src={source} alt={alt} /> : <span>[{alt || url}]</span>;
}
