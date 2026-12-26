/** Configs to begin with, by the name the page gives them. All of them pass `upstreamer check`. */
import api from "./starts/api.toml?raw";
import app from "./starts/app.toml?raw";
import blog from "./starts/blog.toml?raw";
import login from "./starts/login.toml?raw";
import kubernetes from "./starts/kubernetes.toml?raw";
import sessions from "./starts/sessions.toml?raw";
import shop from "./starts/shop.toml?raw";
import site from "./starts/static.toml?raw";

export const STARTS: Record<string, string> = {
  "a shop": shop,
  "one app": app,
  "a static site": site,
  "a blog that stays up": blog,
  "sticky carts": sessions,
  "an api with limits": api,
  "an app behind a login": login,
  kubernetes,
};

export const FIRST = shop;
