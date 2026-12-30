import { Dynamic } from "@solidjs/web";
import { Link } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { ARTICLE_BODIES } from "../../content";
import {
  type CollectionArticle,
  type ContentCollection,
  formatArticleDate,
  type ProseCollectionId,
} from "../../lib/content-collection";
import { ArticleGradient } from "./ArticleGradient";
import { DataArticleFrame } from "./DataArticleFrame";
import "./Article.css";

export interface ArticlePageProps {
  collection: ContentCollection<ProseCollectionId>;
  article: CollectionArticle;
}

export function ArticlePage(props: ArticlePageProps) {
  const body = () => ARTICLE_BODIES[props.collection.id][props.article.slug];

  return (
    <DataArticleFrame
      collection={props.collection}
      article={props.article}
      pageClass="landing-page post-article"
      articleClass="post-container post-article-body"
    >
      <header class="post-article-header" data-enter="post-copy">
        <Link class="post-article-back" to={props.collection.indexRoute}>
          {props.collection.backLabel}
        </Link>
        <h1 class="post-article-title">{props.article.title}</h1>
        <p class="post-article-standfirst">{props.article.description}</p>
        <p class="post-meta post-article-byline">
          <time datetime={props.article.publishedAt}>{formatArticleDate(props.article.publishedAt)}</time>
          <span aria-hidden="true"> · </span>
          <span>{props.article.author}</span>
          <Show when={props.article.updatedAt}>
            {(updatedAt) => (
              <>
                <span aria-hidden="true"> · </span>
                <span>Updated {formatArticleDate(updatedAt())}</span>
              </>
            )}
          </Show>
        </p>
      </header>

      <div class="post-article-art" data-enter="post-art">
        <Show when={props.article.slug} keyed>
          {(slug) => (
            <ArticleGradient
              title={props.article.title}
              art={{ collection: props.collection, slug, shape: "article" }}
              mode="live"
            />
          )}
        </Show>
      </div>

      <div class="post-prose" data-enter="post-prose">
        <Show when={body()}>{(Body) => <Dynamic component={Body()} />}</Show>
      </div>
    </DataArticleFrame>
  );
}
