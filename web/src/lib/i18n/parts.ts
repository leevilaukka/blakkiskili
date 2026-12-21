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
  {
    chart: {
      label: "Uppskattad promillekurva. {summary}. Med piltangenterna kan du bläddra bland tidpunkterna.",
      line_now: "{name} {value} promille",
      line_peak: "{name} topp {value} promille",
      now: "nu",
      table: "Tabell",
      name: "Namn",
      current: "Nu",
      peak: "Topp",
    },
    share: {
      nothing: "Diagrammet har just nu inget att dela.",
      file: "diagram.png",
      ready: "Bilden är klar: dela",
      drawing: "Ritar…",
      share: "Dela som bild",
    },
    float: {
      hint: "Visar diagrammet i ett litet fönster ovanpå andra fönster.",
      close: "Stäng fönstret",
      open: "Flytande fönster",
    },
    note: {
      undo: "Ångra",
      undo_title: "Ångra (Ctrl+Z)",
      added: "Tillagd: {drink}",
      queued: "Sparad, skickas när anslutningen kommer tillbaka: {drink}",
    },
    juo: {
      tab: "Drick",
      no_choices: "Inga snabbval ännu. Lägg till favoriter på sidan Lägg till dryck.",
      let_go: "{n} port. · släpp",
      slide: "Dra för att dricka och släpp",
    },
    close: "Stäng",
    cancel: "Avbryt",
    delete: "Radera",
    shortcuts: {
      title: "Kortkommandon",
      add: "Lägg till dryck",
      search: "Till sökfältet",
      undo: "Ångra den nyss tillagda drycken",
      help: "Den här hjälpen",
    },
    update: {
      text: "Det finns en ny version av Bläkkiskili.",
      reload: "Uppdatera",
    },
    suspended: {
      title: "Användningen av ditt konto är spärrad",
      text: "En administratör har spärrat användningen av ditt konto {until}. Du kan ändå ladda ner alla dina uppgifter och radera ditt konto.",
      for_now: "tills vidare",
      until: "till {date} kl. {time}",
      help: "Hjälp",
      terms: "Användarvillkor",
      privacy: "Dataskyddsbeskrivning",
      download: "Ladda ner alla uppgifter",
    },
    delete_account: {
      title: "Radera kontot",
      text: "När kontot raderas raderas genast alla uppgifter som rör dig. Det går inte att ångra.",
      open: "Jag vill radera mitt konto",
      type_before: "Skriv",
      type_after: "för att bekräfta",
      word: "radera",
      button: "Radera kontot och alla mina uppgifter",
    },
    logout: {
      waiting: (n: number) =>
        n === 1
          ? "En dryck väntar fortfarande på anslutning. Om du loggar ut nu raderas den från den här enheten och loggas inte."
          : `${n} drycker väntar fortfarande på anslutning. Om du loggar ut nu raderas de från den här enheten och loggas inte.`,
      ok: "Logga ut",
    },
    moved: "Den här enhetens uppgifter flyttades till kontot: {drinks} drycker{favorites}.",
    moved_favorites: " och {n} favoriter",
    passkey: "Passkey",
    outbox: {
      refused: "{drink} loggades inte: {error}",
      sent: (n: number) => (n === 1 ? "Den väntande drycken skickades." : `${n} väntande drycker skickades.`),
    },
  },
);
