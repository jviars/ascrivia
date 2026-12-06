// Paints the saved theme before the first frame, so a pack's theme never flashes the default colors.
//
// The appearance provider keeps a small cache in localStorage: the derived CSS variables for each tone
// the active theme has. The inline script in app/layout.tsx reads it and the light/dark mode, then sets
// the .dark class and the variables on <html>. Pages that wear Ascrivia's own look (see theme-scope.ts)
// skip the cache and are always light, marked with data-app-theme="brand". Values are applied one property at a time with
// style.setProperty, never as stylesheet text, and are checked against the same rules as isSafeCssValue.

import { STORAGE_KEYS } from "@/lib/brand"
import type { ThemeTone } from "./package-format"
import { THEME_VARIABLE_NAMES, isSafeCssValue, type ThemeVariables } from "./theme-tokens"
import { BRAND_PAGE_PATTERN } from "./theme-scope"

export const THEME_CACHE_KEY = "ascrivia-appearance"
const THEME_CACHE_VERSION = 1

export interface ThemeBootCache {
  v: typeof THEME_CACHE_VERSION
  id: string
  light?: ThemeVariables
  dark?: ThemeVariables
}

export function writeThemeBootCache(id: string, variables: Partial<Record<ThemeTone, ThemeVariables>> | null) {
  try {
    if (!variables || (!variables.light && !variables.dark)) {
      window.localStorage.removeItem(THEME_CACHE_KEY)
      return
    }
    const cache: ThemeBootCache = { v: THEME_CACHE_VERSION, id, ...variables }
    window.localStorage.setItem(THEME_CACHE_KEY, JSON.stringify(cache))
  } catch {
    // Private browsing can block localStorage; the theme still applies once the app loads.
  }
}

// Kept as plain ES5 so it runs before any bundle loads. JSON.stringify quotes every value it embeds.
export const THEME_BOOT_SCRIPT = `(function(){try{
var d=document.documentElement,s=window.localStorage;
var m=s.getItem(${JSON.stringify(STORAGE_KEYS.theme)})||"system";
var sys=window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
var p=(window.location&&window.location.pathname)||"";
var brand=new RegExp(${JSON.stringify(BRAND_PAGE_PATTERN)}).test(p);
var tone=brand?"light":m==="dark"||m==="light"?m:sys;
var c=null;if(!brand){try{c=JSON.parse(s.getItem(${JSON.stringify(THEME_CACHE_KEY)})||"null")}catch(e){}}
var names=${JSON.stringify(THEME_VARIABLE_NAMES)};
if(c&&c.v===${THEME_CACHE_VERSION}&&(c.light||c.dark)){
if(!c[tone])tone=c.light?"light":"dark";
var vars=c[tone];
for(var i=0;i<names.length;i++){var v=vars[names[i]];
if(typeof v==="string"&&v.length<=300&&/^[#%(),.\\/\\s0-9a-z-]*$/i.test(v)&&!/url\\s*\\(/i.test(v))d.style.setProperty(names[i],v)}
}
d.classList.toggle("dark",tone==="dark");d.style.colorScheme=tone;
if(brand)d.setAttribute("data-app-theme","brand");
}catch(e){}})()`

// Same checks as the boot script, for the runtime path.
export function applyThemeVariables(root: HTMLElement, variables: ThemeVariables | null) {
  for (const name of THEME_VARIABLE_NAMES) {
    const value = variables?.[name]
    if (value !== undefined && isSafeCssValue(value)) root.style.setProperty(name, value)
    else root.style.removeProperty(name)
  }
}
