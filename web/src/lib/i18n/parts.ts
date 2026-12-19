import { messages } from "./messages.ts";

/** Shared components: the chart, sharing, the drink note, the Juo tab, dialogs, banners. */
export default messages(
  {
    chart: {
      label: "Arvioitu promillekäyrä. {summary}. Nuolinäppäimillä voit selata hetkiä.",
      line_now: "{name} {value} promillea",
      line_peak: "{name} huippu {value} promillea",
      now: "nyt",
      table: "Taulukko",
      name: "Nimi",
      current: "Nyt",
      peak: "Huippu",
    },
    share: {
      nothing: "Kuvaajassa ei ole nyt mitään jaettavaa.",
      file: "kuvaaja.png",
      ready: "Kuva valmis: jaa",
      drawing: "Piirretään…",
      share: "Jaa kuvana",
    },
    float: {
      hint: "Näyttää kuvaajan pienessä ikkunassa muiden ikkunoiden päällä.",
      close: "Sulje ikkuna",
      open: "Kelluva ikkuna",
    },
    note: {
      undo: "Kumoa",
      undo_title: "Kumoa (Ctrl+Z)",
      added: "Lisätty: {drink}",
      queued: "Tallennettu, lähtee kun yhteys palaa: {drink}",
    },
    juo: {
      tab: "Juo",
      no_choices: "Ei vielä pikavalintoja. Lisää suosikkeja Lisää juoma -sivulla.",
      let_go: "{n} ann. · päästä irti",
      slide: "Liu'uta juomaan ja päästä irti",
    },
    close: "Sulje",
    cancel: "Peruuta",
    delete: "Poista",
    shortcuts: {
      title: "Pikanäppäimet",
      add: "Lisää juoma",
      search: "Hakukenttään",
      undo: "Kumoa juuri lisätty juoma",
      help: "Tämä ohje",
    },
    update: {
      text: "Bläkkiskilistä on uusi versio.",
      reload: "Päivitä",
    },
    suspended: {
      title: "Tunnuksesi käyttö on estetty",
      text: "Ylläpitäjä on estänyt tunnuksesi käytön {until}. Voit silti ladata kaikki tietosi ja poistaa tunnuksesi.",
      for_now: "toistaiseksi",
      until: "{date} klo {time} asti",
      help: "Ohjeet",
      terms: "Käyttöehdot",
      privacy: "Tietosuojaseloste",
      download: "Lataa kaikki tiedot",
    },
    delete_account: {
      title: "Poista tunnus",
      text: "Tunnuksen poistaminen poistaa kaiken sinuun liittyvän tiedon heti. Sitä ei voi perua.",
      open: "Haluan poistaa tunnukseni",
      type_before: "Kirjoita",
      type_after: "vahvistaaksesi",
      word: "poista",
      button: "Poista tunnus ja kaikki tietoni",
    },
    logout: {
      waiting: (n: number) =>
        n === 1
          ? "Yksi juoma odottaa vielä yhteyttä. Jos kirjaudut ulos nyt, se poistetaan tältä laitteelta eikä sitä kirjata."
          : `${n} juomaa odottaa vielä yhteyttä. Jos kirjaudut ulos nyt, ne poistetaan tältä laitteelta eikä niitä kirjata.`,
      ok: "Kirjaudu ulos",
    },
    moved: "Tämän laitteen tiedot siirrettiin tunnukseen: {drinks} juomaa{favorites}.",
    moved_favorites: " ja {n} suosikkia",
    passkey: "Pääsyavain",
    outbox: {
      refused: "{drink} jäi kirjaamatta: {error}",
      sent: (n: number) => (n === 1 ? "Odottanut juoma lähetetty." : `${n} odottanutta juomaa lähetetty.`),
    },
  },
  {
    chart: {
      label: "Estimated permille curve. {summary}. Use the arrow keys to move through the times.",
      line_now: "{name} {value} permille",
      line_peak: "{name} peak {value} permille",
      now: "now",
      table: "Table",
      name: "Name",
      current: "Now",
      peak: "Peak",
    },
    share: {
      nothing: "There's nothing on the chart to share right now.",
      file: "chart.png",
      ready: "Picture ready: share",
      drawing: "Drawing…",
      share: "Share as picture",
    },
    float: {
      hint: "Shows the chart in a small window on top of other windows.",
      close: "Close window",
      open: "Floating window",
    },
    note: {
      undo: "Undo",
      undo_title: "Undo (Ctrl+Z)",
      added: "Added: {drink}",
      queued: "Saved, goes once you're back online: {drink}",
    },
    juo: {
      tab: "Drink",
      no_choices: "No quick picks yet. Add favourites on the Add a drink page.",
      let_go: "{n} std drinks · let go",
      slide: "Slide to a drink and let go",
    },
    close: "Close",
    cancel: "Cancel",
    delete: "Delete",
    shortcuts: {
      title: "Keyboard shortcuts",
      add: "Add a drink",
      search: "To the search field",
      undo: "Undo the drink just added",
      help: "This help",
    },
    update: {
      text: "There's a new version of Bläkkiskili.",
      reload: "Update",
    },
    suspended: {
      title: "Your account has been blocked",
      text: "An admin has blocked your account {until}. You can still download all your data and delete your account.",
      for_now: "until further notice",
      until: "until {date} at {time}",
      help: "Help",
      terms: "Terms of use",
      privacy: "Privacy notice",
      download: "Download all data",
    },
    delete_account: {
      title: "Delete account",
      text: "Deleting your account deletes everything about you at once. It can't be undone.",
      open: "I want to delete my account",
      type_before: "Type",
      type_after: "to confirm",
      word: "delete",
      button: "Delete my account and all my data",
    },
    logout: {
      waiting: (n: number) =>
        n === 1
          ? "One drink is still waiting for a connection. If you sign out now, it's deleted from this device and not logged."
          : `${n} drinks are still waiting for a connection. If you sign out now, they're deleted from this device and not logged.`,
      ok: "Sign out",
    },
    moved: "This device's data was moved to the account: {drinks} drinks{favorites}.",
    moved_favorites: " and {n} favourites",
    passkey: "Passkey",
    outbox: {
      refused: "{drink} wasn't logged: {error}",
      sent: (n: number) => (n === 1 ? "The waiting drink was sent." : `${n} waiting drinks were sent.`),
    },
  },
);
