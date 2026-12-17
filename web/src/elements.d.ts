// HTML that Svelte's element types don't know yet.
import "svelte/elements";

declare module "svelte/elements" {
  interface HTMLInputAttributes {
    /** A checkbox drawn as a switch (Safari 17.4+: an iOS switch with its own tick); a checkbox elsewhere. */
    switch?: boolean | null;
  }
}
