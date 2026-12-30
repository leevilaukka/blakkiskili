// The small pages: /tg, /join, /liity/<code>, /share, the error page and the doc pages' titles.
import { messages } from "./messages.ts";

const fi = {
  docs: { help: "Ohje", terms: "Käyttöehdot", privacy: "Yksityisyys", changelog: "Mitä uutta" },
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
    full: "Ryhmä on täynnä, joten siihen ei voi juuri nyt liittyä. Jos joku lähtee, tämä kutsu toimii taas.",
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
    eaten: "Kili söi tämän sivun",
    error: "Virhe",
    failed: "Jokin meni pieleen",
    not_found_text: "Osoitteessa ei ole sivua. Linkki voi olla vanha tai kirjoitettu väärin.",
    failed_text: "Sivua ei voitu näyttää. Päivitä sivu, tai palaa etusivulle.",
    home: "Etusivulle",
  },
};

const en: typeof fi = {
  docs: { help: "Help", terms: "Terms of use", privacy: "Privacy", changelog: "What's new" },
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
    shared: "In the group you see each other's permille estimates and how many standard drinks you've had.",
    member: "You're already in the group: open it",
    join: "Join the group",
    full: "The group is full, so nobody can join it right now. If someone leaves, this invite works again.",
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
    eaten: "Kili ate this page",
    error: "Error",
    failed: "Something went wrong",
    not_found_text: "There's no page at this address. The link may be old or mistyped.",
    failed_text: "The page couldn't be shown. Refresh it, or go back to the home page.",
    home: "To the home page",
  },
};

const sv: typeof fi = {
  docs: { help: "Hjälp", terms: "Användarvillkor", privacy: "Integritet", changelog: "Nyheter" },
  tg: {
    title: "Öppna Bläkkiskili i webbläsaren",
    text: "I Telegrams webbversion kan Bläkkiskili inte logga in dig. Öppna det i webbläsaren eller i Telegram-appen på telefonen eller datorn.",
    open: "Öppna i webbläsaren",
  },
  join: { title: "Gå med i gruppen", joining: "Går med…", my_groups: "Mina grupper" },
  jam: {
    title: "Snabbinbjudan",
    invites: "{name} bjuder in dig till gruppen",
    members: (n: number) => (n === 1 ? "1 medlem" : `${n} medlemmar`),
    valid: "inbjudan gäller till {until}",
    shared: "I gruppen ser ni varandras promilleuppskattningar och hur många portioner ni druckit.",
    member: "Du är redan med i gruppen: öppna den",
    join: "Gå med i gruppen",
    full: "Gruppen är full, så det går inte att gå med just nu. Om någon lämnar gruppen fungerar den här inbjudan igen.",
    with_account: "Gå med via ett konto",
    needs_account_local: "Grupper kräver ett konto. Logga in eller skapa ett konto, så flyttas den här enhetens drycker dit och du kan gå med.",
    needs_account: "Grupper kräver ett konto. Logga in eller skapa ett konto, så kommer du tillbaka hit för att gå med.",
    sign_in: "Logga in eller skapa ett konto",
    home: "Till startsidan",
  },
  share: {
    title: "Delat",
    reading: "Läser streckkoden…",
    no_barcode: "Ingen streckkod hittades i bilden",
    no_barcode_text: "Ta bilden så att streckkoden är skarp och helt med i bilden, eller sök drycken själv.",
    no_photo: "Bilden kom inte fram",
    no_photo_text: "Appen var ännu inte redo att ta emot bilden. Dela bilden på nytt eller sök drycken själv.",
    unknown: "Kändes inte igen",
    unknown_text:
      "Det som delades innehöll ingen inbjudningslänk till Bläkkiskili, ingen länk till en produktsida hos Alko eller Alkometriikka, inget streckkodsnummer och inget produktnamn. Du kan söka drycken själv.",
    add: "Lägg till dryck",
  },
  error: {
    not_found: "Sidan hittades inte",
    eaten: "Kili åt upp den här sidan",
    error: "Fel",
    failed: "Något gick snett",
    not_found_text: "Det finns ingen sida på den här adressen. Länken kan vara gammal eller felskriven.",
    failed_text: "Sidan kunde inte visas. Uppdatera sidan eller gå tillbaka till startsidan.",
    home: "Till startsidan",
  },
};

export default messages(fi, en, sv);
