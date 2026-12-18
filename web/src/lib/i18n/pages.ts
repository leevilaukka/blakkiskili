// The small pages: /tg, /join, /liity/<code>, /share, the error page and the doc pages' titles.
import { messages } from "./messages.ts";

const fi = {
  docs: { help: "Ohje", terms: "Käyttöehdot", privacy: "Yksityisyys" },
  tg: {
    title: "Avaa Bläkkiskili selaimessa",
    text: "Telegramin selainversiossa Bläkkiskili ei voi kirjata sinua sisään. Avaa se selaimessa tai Telegram-sovelluksessa puhelimella tai tietokoneella.",
    open: "Avaa selaimessa",
  },
  join: { title: "Liity ryhmään", joining: "Liitytään…", my_groups: "Omat ryhmät" },
  jam: {
    title: "Pikakutsu",
    invites: "{name} kutsuu sinut ryhmään",
    members: (n: number) => (n === 1 ? "1 jäsen" : `${n} jäsentä`),
    valid: "kutsu voimassa {until} asti",
    shared: "Ryhmässä näette toistenne promillearviot ja juotujen annosten määrät.",
    member: "Olet jo ryhmässä: avaa se",
    join: "Liity ryhmään",
    with_account: "Liity tunnuksella",
    needs_account_local: "Ryhmät tarvitsevat tunnuksen. Kirjaudu tai luo tunnus, niin tämän laitteen juomat siirretään siihen ja pääset liittymään.",
    needs_account: "Ryhmät tarvitsevat tunnuksen. Kirjaudu tai luo tunnus, niin palaat tähän liittymään.",
    sign_in: "Kirjaudu tai luo tunnus",
    home: "Etusivulle",
  },
  share: {
    title: "Jaettu",
    reading: "Luetaan viivakoodia…",
    no_barcode: "Kuvasta ei löytynyt viivakoodia",
    no_barcode_text: "Ota kuva niin, että viivakoodi on terävänä ja kokonaan kuvassa, tai hae juoma itse.",
    no_photo: "Kuva ei tullut perille",
    no_photo_text: "Sovellus ei ollut vielä valmis ottamaan kuvaa vastaan. Jaa kuva uudelleen tai hae juoma itse.",
    unknown: "Ei tunnistettu",
    unknown_text:
      "Jaetussa ei ollut Bläkkiskilin kutsulinkkiä, Alkon tai Alkometriikan tuotesivun linkkiä, viivakoodin numeroa eikä tuotteen nimeä. Voit hakea juoman itse.",
    add: "Lisää juoma",
  },
  error: {
    not_found: "Sivua ei löytynyt",
    error: "Virhe",
    failed: "Jokin meni pieleen",
    not_found_text: "Osoitteessa ei ole sivua. Linkki voi olla vanha tai kirjoitettu väärin.",
    failed_text: "Sivua ei voitu näyttää. Päivitä sivu, tai palaa etusivulle.",
    home: "Etusivulle",
  },
};

const en: typeof fi = {
  docs: { help: "Help", terms: "Terms of use", privacy: "Privacy" },
  tg: {
    title: "Open Bläkkiskili in a browser",
    text: "Bläkkiskili can't sign you in on Telegram Web. Open it in a browser, or in the Telegram app on your phone or computer.",
    open: "Open in a browser",
  },
  join: { title: "Join a group", joining: "Joining…", my_groups: "My groups" },
  jam: {
    title: "Quick invite",
    invites: "{name} invites you to a group",
    members: (n: number) => (n === 1 ? "1 member" : `${n} members`),
    valid: "invite valid until {until}",
    shared: "In the group you see each other's estimated BAC and how many standard drinks you've had.",
    member: "You're already in the group: open it",
    join: "Join the group",
    with_account: "Join with an account",
    needs_account_local: "Groups need an account. Sign in or create one, and this device's drinks are moved to it before you join.",
    needs_account: "Groups need an account. Sign in or create one, and you'll come back here to join.",
    sign_in: "Sign in or create an account",
    home: "To the home page",
  },
  share: {
    title: "Shared",
    reading: "Reading the barcode…",
    no_barcode: "No barcode found in the picture",
    no_barcode_text: "Take the picture with the barcode sharp and wholly in it, or search for the drink yourself.",
    no_photo: "The picture didn't arrive",
    no_photo_text: "The app wasn't ready to receive the picture yet. Share it again or search for the drink yourself.",
    unknown: "Not recognised",
    unknown_text:
      "What you shared had no Bläkkiskili invite link, Alko or Alkometriikka product link, barcode number or product name. You can search for the drink yourself.",
    add: "Add a drink",
  },
  error: {
    not_found: "Page not found",
    error: "Error",
    failed: "Something went wrong",
    not_found_text: "There's no page at this address. The link may be old or mistyped.",
    failed_text: "The page couldn't be shown. Refresh it, or go back to the home page.",
    home: "To the home page",
  },
};

export default messages(fi, en);
