// TV and Chromecast browsers run old Chromium (a Chromecast 4K reports Chrome 92), which drops every
// @layer block, and with it all of Tailwind. Flatten the layers into plain rules, keeping their
// precedence through specificity.
import cascadeLayers from "@csstools/postcss-cascade-layers";

export default { plugins: [cascadeLayers()] };
