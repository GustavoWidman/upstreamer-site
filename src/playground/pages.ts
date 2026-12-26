/** The pages of the docs that the playground leads to. */
export interface Page {
  title: string;
  href: string;
}

const page = (title: string, slug: string): Page => ({ title, href: `/docs/${slug}` });

export const PAGES = {
  routes: page("routes", "routes"),
  proxy: page("proxy", "proxy"),
  https: page("https", "https"),
  files: page("static files", "static-files"),
  cache: page("caching", "caching"),
  balance: page("load balancing", "load-balancing"),
  auth: page("forward auth", "forward-auth"),
  login: page("basic auth", "basic-auth"),
  limits: page("rate limits", "rate-limits"),
  body: page("body limits", "body-limits"),
  errors: page("errors", "errors"),
  cdn: page("behind a cdn", "behind-a-cdn"),
  kubernetes: page("kubernetes", "kubernetes"),
  observe: page("observe", "observe"),
  config: page("every key", "config"),
};
