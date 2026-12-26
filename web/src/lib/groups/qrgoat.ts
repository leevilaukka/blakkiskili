// The goat in the middle of our QR codes, as a data: URL inside the page's own code. As a file of its
// own it could fail to load alone (the server restarting for a deploy), and the browser drew a
// broken image over the code. scripts/pwa-icons.ts makes the picture.
export { default as QR_GOAT } from "../assets/qr-goat.png?inline";
