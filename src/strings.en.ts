// The bots' texts in English: the same keys and placeholders as the Finnish source in strings.ts
// (FI), which the type checker and test/i18n.test.ts enforce. Telegram HTML, filled with fmt().
// Command names stay Finnish (/tunnus, /moro, …): they are the same for everyone.
// Emoji are written out here (not E): importing strings.ts would make the two modules a cycle.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; translated December 2026.

import type { DiscordStrings, PlatformNames, Strings } from "./strings.ts";

export const PLATFORM_NAMES_EN: PlatformNames = {
  telegram: "Telegram",
  discord: "Discord",
  google: "Google",
  microsoft: "Microsoft",
  github: "GitHub",
  passkey: "Passkey",
};

export const EN: Strings = {
  drink_responses: [
    "Bäää.",
    "To the next rise.",
    "Remember to drink water!",
    "Morning begins with A.",
    "Remember to drink water!",
    "Drink booze, booze is good.",
    "Go is go.",
    "Loers laerae, booze!",
    "Remember to drink water!",
    "Bäää-rilliant!",
  ],

  jam_share: {
    title: "Quick invite to {group}",
    text: "Join the group <b>{group}</b> on Bläkkiskili. The invite is valid until {until}.",
    text_open: "Join the group <b>{group}</b> on Bläkkiskili.",
    button: "Join the group",
  },
  yes: "Yes",
  no: "No",
  back: "« Back",
  male: "Male",
  female: "Female",
  standard_drinks: "{n} standard drinks",

  site: {
    discord_server: "Discord server",
    discord_user: "Discord user",
    telegram_group: "Telegram group",
    telegram_user: "Telegram user",
    former_member: "Former member",
  },

  language: {
    button: "🌐 Kieli · Language · Språk",
    title: "Kieli · Language · Språk",
    on_select:
      "Valitse kieli, jolla vastaan sinulle. Ryhmissä puhun aina suomea.\n\nChoose the language I use with you. In groups I always speak Finnish.\n\nVälj vilket språk jag använder med dig. I grupper talar jag alltid finska.",
    names: { fi: "🇫🇮 Suomi", en: "🇬🇧 English", sv: "🇸🇪 Svenska" },
    current: "✅ {name}",
    changed: "Language changed: English.",
  },

  chart: {
    title: "Permille chart",
    title_of: "Permille chart feat. {name}",
    night_title: "{Weekday} night feat. {name}",
    prev: "‹ Previous",
    next: "Next ›",
    all: "All",
    axis_permilles: "Permille",
    axis_time: "Time",
    now: "now",
    forecast: "forecast",
    subtitle: "Estimated blood alcohol · {date} at {time}",
    subtitle_range: "Estimated blood alcohol {from} – {to} · figures are peaks",
    at: "{date} at {time}",
  },

  links: {
    open_site: "Open Bläkkiskili",
    open_data: "Open the download page",
    open_group: "Open the group's page",
    here: "here",
  },

  contact: {
    source: " Source code: {url}.",
    version_link: ' Version: <a href="{url}">{short}</a>.',
    version_code: " Version: <code>{short}</code>.",
    maintainer: "\n\nMaintainer: {who}.",
    maintainer_telegram: "\n\nMaintainer: {who}. Questions, ideas and bug reports can be sent directly on Telegram.",
  },

  short_permilles: "<b>Now:</b> {permilles}‰ - <b>30min:</b> {permilles30Min}‰",
  long_permilles:
    "<b>Now:</b> {permilles}‰ - <b>30min:</b> {permilles30Min}‰.\nThere are {grams} grams of alcohol in your blood, which equals {standard_drinks} standard drinks. You'll be sober in {hours}h {minutes}min.\n\nThe last three days:\n{drink_list}",

  header: "🐐 <b>Bäää - {title}</b> 🐐\n\n",
  header_permilles: "<b>Now:</b> {permilles}‰ - <b>30min:</b> {permilles30Min}‰\n\n",

  user404: "Register first: open /start in a private chat with me and choose Create account, or use the command /tunnus.",
  user404_group: "Register first by sending me /start in a private chat.",
  terms_required: "Accept the terms of use first: create your account again with /tunnus.",
  use_only_in_private: "Use this command only in a private chat with me!",
  use_only_in_chats: "Use this command only in groups!",
  start_in_group: "Hi! Send /moro to the group to get on its lists. If you don't have an account yet, first send me /start in a private chat.",
  unauthorized: "Not allowed.",
  error: "Serious error! Start the command again; that usually fixes it.",
  unknown_text: "What? Open the menu with /start or read the help with /help.",
  restricted: {
    until: "until {date}",
    forever: "until further notice",
    all: "🚫 An admin has blocked the use of your account {when}.\n\nYou can still download all your data with /tiedot, read the help and the privacy notice (/help) and delete your account.",
    products: "🚫 An admin has blocked you from adding and editing products {when}.",
    reports: "🚫 An admin has blocked you from sending error reports {when}.",
    delete_button: "🗑 Delete account",
    help_button: "ℹ Help and privacy",
    cooldown: "Slow down a bit! 🐐 Too many messages again and again, so I'll answer again in about {minutes} min.",
    flood: "Slow down a bit! 🐐 Too many messages in a short time, try again in a moment.",
  },

  start: {
    title: "Bläkkiskili",
    on_select:
      "There are {grams} grams of alcohol in your blood, which equals {standard_drinks} standard drinks. You'll be sober in {hours}h {minutes}min.{energy}{drink_list}",
    drinks3h: "\n\n<b>The last three hours:</b>\n{list}",
    on_select_nonuser:
      "Bläkkiskili helps you and your friends keep track of how drunk you are (read: your blood alcohol in permille). First create an account by choosing <b>Create account</b>. Then you can start logging drinks from the drink menu, and I'll give you estimates of your blood alcohol in permille (‰). You can also add me to a group, and then /promillet shows the levels of everyone in the group. Each member must say /moro in the group to get on its list, though.\n\nDid you use the old Bläkkisvuohi? You can bring your data over by choosing <b>Import old data</b>.\n\nOnce you have an account, you can also use Bläkkiskili on the <a href=\"https://blakkiskili.party\">website</a>, which has a few extras, such as a drink diary and group charts on a big screen. Get a sign-in link with /web.",
  },

  juo: {
    button: "🥂 Drink",
    title: "Drink",
    drinks1h: "<b>The last hour:</b>\n{list}\n\n",
    on_select:
      "Choose your drink from the menus below. If you can't find it, tap <b>Custom drink</b>. If you forgot to log drinks, you can add them afterwards with <b>Late entry</b>. If you logged a wrong drink by mistake, choose <b>Undo</b>. The bottom buttons are shortcuts: your <b>Favourites</b> and your two latest drinks.",
    on_drink: "{drink_response}\n\nDrink saved: {drink}{energy}",
    miedot: { button: "🍻 Beer and cider", title: "Beer and cider", on_select: "Choose a beer, cider or long drink." },
    viinit: { button: "🍷 Wine", title: "Wine", on_select: "Choose a wine." },
    shotit: { button: "🥃 Shots", title: "Shots", on_select: "Choose a shot." },
    oma: {
      button: "📝 Custom drink",
      title: "Custom drink",
      on_select: "Log your own drink. {help}",
      help: "Write the drink as centilitres and percent.\nE.g.\n<code>33cl 5.1%</code>, or <code>33 5.1</code>",
      error_words: "Too many or too few words. {help}",
      error_cl: "The centilitres aren't a number. {help}",
      error_vol: "The percentage isn't a number. {help}",
      error_exceeds: "That's too much pure alcohol. Check the numbers.",
      description: "Custom drink - {cl}cl {vol}%",
    },
    favorites: {
      button: "⭐ Favourites",
      title: "Favourites",
      on_select:
        "Favourites are your own shortcuts: one tap logs the drink again with the same amount. They're also in the Drink menu. You can have at most {max} favourites.\n\nTo make the drink you logged last a favourite, choose <b>Add latest drink</b>. Choose a favourite to log it, pick another amount or remove it.",
      empty: "You have no favourites yet.",
      add_button: "➕ Add latest drink",
      remove_button: "🗑 Remove from favourites",
      log_button: "Log",
      detail: "<b>{name}</b>\n\nLog the drink as it is or choose another amount of the same product. You can also remove the favourite.",
      added: "Added to favourites: {name}",
      exists: "{name} is already a favourite.",
      full: "You can have at most {max} favourites. Remove one first.",
      no_drinks: "You haven't logged any drinks yet, so there's nothing to add.",
      removed: "Favourite removed: {name}",
      gone: "Favourite not found.",
    },
    mixes: {
      button: "🍹 My drinks",
      title: "My drinks",
      on_select: "One tap logs the drink. Drinks are made from parts and edited on the website: Add a drink → Custom → <b>Make a drink from parts</b>.",
      gone: "Drink not found.",
    },
    late: {
      button: "⏱ Late entry",
      title: "Late entry",
      on_select:
        "With a late entry you can log forgotten drinks many hours afterwards.\n\nHow far back do you want to enter forgotten drinks? Give the time in hours.\n\nFor example two and a half hours: <b>2.5</b>\nOne hour and 15 minutes: <b>1.25</b>",
      hours_error: "Invalid hours. Enter a value between 0 and 24.",
      input_drinks:
        "Write the drinks like this:\nCentilitres Percent.\nFor example: <code>33 4.7</code>\n\nPut each drink on its own line, or send several messages.",
      words_error: "The number of words must be even.",
      drink_error: "Check the centilitres and percentage of drink {drink}!",
      out_of_limits: "Check the centilitres and percentage of drink {drink}: the amount of alcohol is beyond the limits!",
      drinks_correct:
        "{count} drink(s) entered. You can keep adding drinks or press <b>Save</b> to log the drinks entered.\n\nDrinks entered so far:\n{list}",
      drink_name: "Late entry",
      save: "💾 Save",
      saved: "{drink_response} {count} drinks logged afterwards!\n\n{short}",
      nothing_to_save: "No drinks to save. Start the late entry again.",
    },
    undo: {
      button: "❌ Undo",
      title: "Undo",
      on_select: "You're about to undo the drink you had last. Are you sure?\n\nDrink to undo:\n<b>Name:</b> {name}\n<b>Had:</b> {created}",
      no_drinks: "No drinks to undo.",
      success: "Undone. You're now only <b>{permilles}‰</b> drunk, and in 30 min <b>{permilles30Min}‰</b>.",
    },
  },

  search: {
    button: "🔎 Search Alko",
    title: "Search Alko",
    prompt:
      "Write the drink's name, e.g. <code>karhu</code>, <code>lapin kulta</code> or <code>jallu</code>. You can add an amount at the end, e.g. <code>jallu 3 cl</code>. The search covers Alko's range (data: <a href=\"https://alkometriikka.fi\">Alkometriikka</a>). You can also send a photo of a barcode or type its digits.",
    results: "Results for <b>{q}</b>. You can also type a new search.",
    none: "No results for <b>{q}</b>. Try another name or use the <b>Custom drink</b> button.",
    product: "<b>{name}</b>\n{details}\n\nChoose the amount:",
    product_link: "More on Alkometriikka",
    alko_link: "On Alko's site",
    price: "At Alko {price} / {size}",
    per_standard_drink: "{price} / standard drink",
    gone: "The product is no longer in the range. Search again.",
    custom_button: "✏️ Other amount",
    custom_prompt: "<b>{name}</b> ({abv} %)\n\nWrite the amount you drink, e.g. <code>3 cl</code>, <code>25</code> (= cl) or <code>0.5 l</code>.",
    custom_invalid: "I didn't understand the amount.",
    custom_too_much: "That's too much for one drink (search <b>{q}</b>). Check the number.",
    more: "🔎 Search more",
    to_menu: "🥂 Drink menu",
    inline_register: "Create an account first",
    inline_private: "Log drinks in private",
    inline_unavailable: "Search isn't available right now",
    feedback_off:
      "Drink not saved: the bot's inline feedback is off. Use the search in the Drink menu.\n\n(For the admin: BotFather → /setinlinefeedback → Enabled.)",
  },

  energy: {
    session: "Tonight's drinks have about <b>{kcal}</b> kcal.{unknown}",
    unknown: " {count} drink(s) have no energy data.",
  },

  barcode: {
    title: "Barcode",
    found: "Barcode <code>{ean}</code> belongs to this product.",
    gone: "Barcode <code>{ean}</code> belongs to a product that's no longer in Alko's range. If it's sold elsewhere, you can add it yourself.",
    found_custom: "Barcode <code>{ean}</code> belongs to this product added by users.",
    alcohol_free: "Barcode <code>{ean}</code> belongs to <b>{name}</b>, but it's alcohol-free (under 1 %), so it can't be logged as a drink.",
    unknown: "Alko doesn't know barcode <code>{ean}</code>. You can search for the product by name, or if it's, say, from a supermarket, add it yourself.",
    invalid: "I didn't recognise the barcode. Send its digits or a clear photo of it.",
    no_code_in_photo: "I couldn't find a barcode in the photo. Try again from closer and in even light, or type the digits.",
    photo_failed: "Reading the photo failed. Type the barcode's digits.",
    off: "Barcodes aren't in use.",
    rate_limited: "Lots of barcodes have been looked up just now. Try again in a moment.",
    unavailable: "Looking up barcode <code>{ean}</code> didn't work right now. Try again later.",
  },

  custom: {
    add_button: "➕ Add product",
    edit_button: "✏️ Edit product",
    delete_button: "🗑 Delete product",
    skip_button: "Skip",
    title_add: "Add product",
    title_edit: "Edit product",
    kind_prompt:
      "You're adding a product for barcode <code>{ean}</code>. Everyone who scans the same barcode sees it, so copy the details from the package.\n\nWhat kind of drink is it?",
    kind_prompt_edit: "You're editing <b>{name}</b>, the product of barcode <code>{ean}</code>.\n\nWhat kind of drink is it?",
    kinds: { olut: "🍺 Beer, cider or long drink", viini: "🍷 Wine", kuohu: "🥂 Sparkling wine", vakeva: "🥃 Spirits", muu: "🍹 Other (mixed, ready to drink…)" },
    name_prompt: "Write the product's name, e.g. <code>Lapin Kulta IVA</code>.{current}",
    name_error: "The name must be 1–60 characters.",
    amount_prompt:
      "Write the size of one can or bottle and its alcohol percentage, e.g. <code>33cl 4.5%</code> or <code>0.5l 5.3</code>.{current}",
    amount_error: "I didn't understand. Write the size and the percentage, e.g. <code>33cl 4.5%</code>.",
    size_error: "The size must be 1 cl – 5 l.",
    abv_error: "The alcohol percentage must be 1–99 %.",
    no_serving: "That doesn't make a sensible serving. Check the size and the percentage.",
    kcal_prompt:
      "If the package gives the energy, write it in kilocalories per 100 millilitres, e.g. <code>43</code>. Otherwise press Skip.{current}",
    kcal_error: "Write the kilocalories per 100 ml as a number (0–999), or press Skip.",
    current: "\n\nNow: <b>{value}</b>",
    saved: "Product saved. Barcode <code>{ean}</code> now opens it for everyone.",
    updated: "Product updated.",
    not_allowed: "Only whoever added the product or an admin can change it.",
    in_catalogue: "Barcode <code>{ean}</code> is in Alko's range, so you can't add your own product for it.",
    too_many: "You've already added {max} products and can't add more. The admins can verify your account, and then there's no limit.",
    full: "So many products have been added that no new ones can be added right now. Tell the admins.",
    gone: "The product no longer exists. Scan the barcode again.",
    delete_confirm: "Delete <b>{name}</b>, the product of barcode <code>{ean}</code>, for everyone? Drinks already logged stay.",
    deleted: "Product deleted.",
    details: "{kind} · {abv} %",
    added_by_users: "Added by a user, not in Alko's range. Barcode <code>{ean}</code>",
    kind_names: { olut: "Beer, cider or long drink", viini: "Wine", kuohu: "Sparkling wine", vakeva: "Spirits", muu: "Other" },
    report_button: "⚠️ Report an error",
    title_report: "Report an error",
    report_prompt:
      "What's wrong with <b>{name}</b> (barcode <code>{ean}</code>)? Write briefly, e.g. <code>it's 5.5 % not 4.5 %</code>. The message goes to the admins, who will fix the product.",
    report_error: "Write a message, at most 300 characters.",
    report_sent: "Thanks! The report was sent to the admins.",
    report_too_many: "You already have many reports waiting. Try again once the admins have handled them.",
    report_admin:
      "⚠️ <b>Error report on a user-added product</b>\n\n<b>{name}</b>\n{kind} · {size} cl · {abv} %\nBarcode <code>{ean}</code>\n\n{rest}",
    report_admin_page: "Read the message, fix the product and mark the report handled on the admin page:\n{link}",
    report_admin_message: "<b>Message:</b> {message}\n\nFix the product by scanning the barcode with the bot.",
    limit_admin:
      "🔒 <b>{name}</b> tried to add a barcode product but already has {count} products, so their limit is full.\n\nIf their products are fine, verify them on the admin page, and then there's no limit.{link}",
    full_admin:
      "🔒 <b>There are {count} user-added products</b>, so the shared limit is full: only admins and verified adders can add new ones.\n\nGo through the products on the admin page.{link}",
    admin_link: "\n{link}",
    verified_user:
      "✅ <b>Your account has been verified!</b>\n\nAn admin verified you as an adder of barcode products, so you can now add products without a limit. Thanks for the good products!",
  },

  asetukset: {
    button: "⚙ Settings",
    title: "Settings",
    on_select: "In Settings you can edit your account, choose the language, download your data or delete your account.",
    muokkaa: {
      button: "👤 Edit account",
      on_select:
        "Here you can edit your account's weight, height and sex, and change your nickname.\n\nCurrent details:\n<b>Nickname:</b> {name}\n<b>Weight:</b> {weight}kg\n<b>Height:</b> {height}cm\n<b>Sex:</b> {gender}\n<b>Account created:</b> {created}",
      paino: { button: "⚖ Edit weight", on_select: "<b>Weight now:</b> {weight}kg\n\nEnter your new weight as a whole number.", changed: "Weight changed!" },
      pituus: { button: "📏 Edit height", on_select: "<b>Height now:</b> {height}cm\n\nEnter your new height as a whole number.", changed: "Height changed!" },
      sukupuoli: {
        button: "♀♂ Edit sex",
        on_select: "<b>Sex now:</b> {gender}\n\nChoose your new biological sex below:",
        changed: "Sex changed!",
      },
      weight_error: "Weight must be a whole number between 20kg and 250kg.",
      height_error: "Height must be a whole number between 120cm and 240cm.",
    },
    nimi: {
      button: "🔃 Change name",
      on_select:
        "<b>Name now:</b> {name}\n\nYour name can follow Telegram or Discord, or you can type your own. It's shown in web groups and on your own charts. Telegram and Discord groups always show your name on that platform.",
      follow: "{platform}: {name}",
      own: "My own name",
      prompt: "Type your new name (2–32 characters).",
      error: "The name must be 2–32 characters and can't start with @.",
      follows: "Your name is now <b>{name}</b> and stays the same as on {platform}.",
      typed: "Your name is now <b>{name}</b>.",
    },
    kuvaaja: {
      button: "📊 Chart name: {choice}",
      on_select:
        "Choose which name /kuvaaja charts show.\n\n<b>Real name:</b> {full}\n<b>Username:</b> {username}\n\nChosen now: {now}. Without a username, the real name is shown.",
      full: "real name",
      username: "username",
      changed: "Chart name changed!",
    },
    tiedotteet: {
      button: "📣 Announcements",
      on_select:
        "Announcements tell about Bläkkiskili's big changes. With announcement messages on, I send them to you as a message: on Telegram, as a Discord direct message or as a browser notification, if you've turned notifications on. With them off, you see them only the next time you use the bot or the website.\n\nWarnings about your account, such as before an unused account is deleted, come either way.\n\nAnnouncement messages: <b>{now}</b>",
      on: "on",
      off: "off",
      turn_on: "Send announcements as messages",
      turn_off: "Don't send announcements as messages",
      turned_on: "Announcements now come as messages.",
      turned_off: "Announcements are no longer sent as messages.",
    },
    data: { button: "📥 Download my data" },
    vanhat: {
      button: "🗑 Old drinks",
      on_select:
        "I can delete your old drinks automatically, also ones you import later. Breathalyser readings and morning notes from the same time go too.\n\nDeleting old drinks: <b>{now}</b>",
      off: "off",
      older: "older than {age}",
      choose: "Delete those older than {age}",
      months: "{n} months",
      years: "{n} years",
      counts: "drinks {drinks}, readings {readings}, morning notes {mornings}",
      confirm:
        "Delete drinks, readings and morning notes older than {age}, now and automatically from now on?\n\nDeleted now: <b>{counts}</b>. They can't be restored. Old year reviews become empty, and a calibrated model may change to the default one.",
      turned_on: "Choice saved. Deleted: {counts}.",
      turned_off: "Old drinks are no longer deleted automatically.",
      turn_off: "Don't delete old ones",
    },
    nimettomyys: {
      button: "📺 Showing on screens",
      on_select:
        "With a group's screen link, the members' names and permilles can be shown on a TV or other shared screen. You can appear there as <b>Nimetön 1, 2, …</b> (anonymous), with your permilles still shown, or leave yourself off the screens entirely. Group members see your name and permilles anyway, e.g. with /promillet.\n\nThe choice is per group, and the group isn't told. Tap a group to change it: by name → anonymous → not on screens.",
      none: "You aren't in any group yet. Say /moro in a group.",
      hidden: "🙈 {name}: anonymous",
      absent: "🚫 {name}: not on screens",
      shown: "👤 {name}: by name",
      unnamed: "Unnamed group",
    },
    linkit: {
      button: "🔗 Linked services",
      on_select:
        "You can use the same account from several services (e.g. Telegram and Discord). Linked to your account:\n{list}\n\nLink a new service by creating a code and sending it to the Bläkkiskili bot of the other service.",
      item: "- {platform}",
      item_current: "- {platform} (this one)",
      create: "🔑 Create a link code",
      code:
        "Your link code is <code>{code}</code>\n\nSend the Bläkkiskili bot of the other service the message <code>/yhdista {code}</code>. The code works once and expires in {minutes} minutes. Don't give it to anyone: it gets into your account.",
      unlink: "Unlink {platform}",
      unlink_confirm:
        "Unlink {platform} from your account? Your data stays, but you can't use the account from there until you link it again.",
      unlinked: "{platform} unlinked.",
    },
    poista: {
      button: "🗑 Delete account",
      on_select:
        "You're about to delete your account. Accepting deletes everything about you from Bläkkiskili's database, and you can no longer be listed anywhere.\n\nYou can first download your data with /data.\n\nAre you sure you want to delete your account?",
      double_confirm: "Are you absolutely sure? All your data is <b>deleted</b> if you click yes.",
      canceled: "You cancelled deleting your account.",
      deleted: "All your data is now deleted. Nurse your hangover in peace.",
    },
  },

  register: {
    button: "🌟 Create account",
    title: "Create account",
    pick_language:
      "Choose your language, then press <b>Create account</b>.",
    on_select:
      "You need an account for most of the bot's features. For the alcohol calculator I need your weight, height and sex.\n\nStart by entering your weight in kilograms, as a whole number:",
    weight_error: "Enter your weight again. It must be a whole number between 20kg and 250kg.",
    height: "Weight entered. Next, enter your height in centimetres:",
    height_error: "Enter your height again. It must be a whole number between 120cm and 240cm.",
    gender: "Height entered. Next, choose your biological sex:",
    terms: "Sex entered.\n\n{terms}\n\nHave you read and accepted the terms of use?",
    terms_rejected: "Read the terms of use and accept them before you can use the other commands.",
    updated: "You're already registered. Details updated.",
    created:
      "Hi {name}! Your account was created. Remember that all the numbers I give are only estimates, and you can't fully rely on them.\n\nNow, bottoms up!",
  },

  // The private menu's Web (node w) and the web groups under it (g).
  verkko: {
    button: "🌐 Web",
    title: "Web",
    on_select: "Open the Bläkkiskili website, or choose <b>Groups</b> to see your web groups' permilles here.",
    open: "🌐 Open the site",
  },
  ryhmat: {
    button: "👥 Groups",
    title: "Groups",
    on_select: "Pick a web group to see its members' permilles. For Telegram and Discord groups, use /promillet in the group.",
    none: "You're not in any web group. For Telegram and Discord groups, use /promillet in the group.",
  },

  tilastoja: {
    button: "📊 Statistics",
    title: "Statistics",
    on_select:
      "Choose a statistic from the menus below. <b>Consumption</b> gives you figures on your total consumption, and <b>Did I drink?</b> lists the drinks logged in the last 3 days.",
    kulutus: {
      button: "Consumption",
      text: "In <b>{day_count}</b> days you've destroyed <b>{grams}</b> grams of alcohol, which equals <b>{standard_drinks}</b> standard drinks. On average you've had <b>{avg}</b> standard drinks per day.",
      energy: "\n\nThe drinks had about <b>{kcal}</b> kcal of energy.{unknown}",
      hint: "\n\nTo see your recent consumption, write the number of days to look at.",
      days: (n: number) => `${n} days`,
    },
    otinko: { button: "Did I drink?", text: "The last three days:\n\n{list}" },
  },

  import: {
    button: "📥 Import old data",
    title: "Import old data",
    intro:
      "You can import your data from the old Bläkkisvuohi. Download it from the old bot with /data and send the files you got here: <b>user.csv</b>, <b>drinks.csv</b> and, if you like, <b>groups.csv</b>. A zip from this bot's /data or from the website works as it is.\n\nI check that the files are yours: they only work for the same Telegram account they were downloaded with.\n\n{terms}\n\nHave you read and accepted the terms of use?",
    send_files: "Thanks! Now send the files (user.csv, drinks.csv, groups.csv) or a zip to this chat. You can send them together or one at a time. Stop with /start.",
    not_in_flow: "To import your old data, start with /tuo.",
    user_created: "Account created from the old data (weight, height, sex).",
    user_updated: "Account details updated from the old data (weight, height, sex).",
    drinks: "Drink history imported: {inserted} drinks added, {duplicates} were already saved, {invalid} invalid rows skipped.",
    groups: "{groups} group memberships saved. You get on a group's lists by yourself when the new bot is used in the group for the first time.",
    waiting_for_user: "I got the file, but I need user.csv first to create your account. I'll keep this one until then.",
    not_yours: "The file isn't yours: it was downloaded with a different Telegram account. Nothing was imported.",
    unknown_format: "I didn't recognise the file. Send user.csv, drinks.csv or groups.csv downloaded with the old Bläkkisvuohi's /data command, or a zip that has them.",
    empty: "The file is empty.",
    invalid_profile: "The details in user.csv (weight, height or sex) aren't valid. Create your account by hand with Create account, and then import drinks.csv.",
    no_account: "Create an account first (or send user.csv), so I can import the drinks.",
    parse_error: "Reading the file failed. Is it really a CSV file?",
    barcodes: "No need to import barcodes.csv: the barcode products you added are already in the bot for everyone.",
    reports: "product_reports.csv can't be imported: it only lists the error reports the admins haven't handled yet.",
    too_big: "The file is too big.",
    bad_zip: "The zip archive couldn't be opened. Is it intact?",
    nothing_to_import: "The archive had no files to import (user.csv, drinks.csv or groups.csv).",
  },

  changelog: {
    button: "What's new",
    title: "What's new",
    intro: "Bläkkiskili's main changes, newest first. The links in brackets show the change's code on GitHub.",
    more: "\n\nAll changes: {url}",
    kinds: { new: "New", better: "Improved", fixed: "Fixed" },
  },
  help: {
    button: "ℹ Help",
    title: "Help",
    on_select: "What do you need help with?",
    site: {
      title: "Getting started",
      text:
        "<b>What is Bläkkiskili?</b>\nYou log your drinks, and Bläkkiskili estimates your permilles (‰, blood alcohol) from them: how much you have now and when the estimate reaches zero. It is worked out from your weight, height and sex. It isn't a measurement, so don't use it to decide whether you can drive.\n\n<b>How do I log a drink?</b>\nOpen <b>Drink</b> and tap a ready drink, search Alko's products by name, read a barcode with the camera, or type the drink's size and strength under <b>Own drink</b>. The estimate on the home page rises little by little as the alcohol is absorbed.\n\n<b>I forgot to log a drink, what now?</b>\nOn the Drink page, choose under <b>When</b> when you had it. You can change the time of a drink already logged in the Logbook, from the drink's ⋯ menu, and delete the drink from the same menu.\n\n<b>What if a product isn't found?</b>\nThe search has Alko's products. Log others, such as supermarket beers, as a ready drink or by size and strength. If you read a barcode nobody has added, you can add the product for everyone.\n\n<b>How do I get my friends on the same chart?</b>\nCreate a group on the Groups page and send your friends a quick invite from the group's page. Members see each other's names, estimates and numbers of standard drinks. On the group's page you also choose whether you appear on its screens by name, anonymously or not at all.\n\n<b>How do I get or delete my data?</b>\nIn Settings, under <b>Your data</b>, you can download all your data and delete your account.",
    },
    bot_title: "Telegram bot",
    web_note:
      "The rest of this help is about the Telegram bot, and is the same as in the bot's Help menu. Commands such as /data or /nimeton are written to the bot: on the website the same things are on the Drink, Logbook, Groups and Settings pages.",
    about_title: "About",
    general: {
      button: "General",
      title: "Help: General",
      text:
        "Bläkkiskili helps estimate the amount of alcohol in your blood, in permille (‰). You log your drinks with the bot as you drink them, and the bot calculates your permilles from them, taking burn-off into account. You can also add the bot to a group for group statistics.\n\n<b>Use</b>\n\nUsing the bot is simple. Log the drinks you have from the /start menu (or with shortcut commands, see /komennot) and the bot calculates your permilles right away. Using the bot <b>requires an account</b>, so that the estimates are as accurate as possible.\n\n<b>Finding a drink</b>\n\nFind a drink in Alko's range by name (Search Alko in the Drink menu) or by barcode: send me a photo of the product's barcode or type its digits.\n\n<b>Language</b>\n\nYou can change the language to Finnish or Swedish in Settings → 🌐 Kieli · Language · Språk. In groups the bot always speaks Finnish, since its messages there are for everyone.",
    },
    faq: {
      button: "FAQ",
      title: "FAQ",
      on_select: "Choose a topic:",
      juominen: {
        button: "Drinking",
        title: "FAQ: Drinking",
        text:
          "<b>Should I log a drink when I open it or when I finish it?</b>\nLog drinks when you open them. The estimate assumes a drink is 99 % absorbed in 30 minutes. Also, you remember to log a drink better when you open it.\n\n<b>How accurate is the estimate?</b>\nIt's a rough guide. Above about 1.5‰ the formula starts to drift more. The calculation is the same as in the original Bläkkisvuohi.\n\n<b>What is a standard drink?</b>\n12 g of pure alcohol, the Finnish measure: for example a 33 cl beer (4.7 %), a 12 cl glass of wine or a 4 cl shot of spirits (40 %). Other countries measure differently: a US standard drink is 14 g and a UK unit 8 g, so the counts don't compare directly.",
        bot: "\n\n<b>I forgot to log my drinks, what now?</b>\nUse the /jalkikellotus command, or the Late entry button in the /start menu.\n\n<b>Can I find a drink by its barcode?</b>\nYes. Send me, in a private chat, a photo of an Alko product's barcode or type its digits, and I'll open the product so you can log the drink right away. Only the barcode's number is sent to Alkometriikka, nothing about you. Old products no longer in Alko's range may not be found.\n\n<b>What about products Alko doesn't sell?</b>\nIf Alko doesn't know the barcode (supermarket beers and ciders, for example), you can add the product yourself: its name, size and strength. The product you add opens with the same barcode for all users. Products are stored only in this bot, not sent to Alkometriikka. If a product someone else added has an error, press <b>Report an error</b> on it, and the admins will fix it.",
        // With the website on.
        web: "\n\n<b>What if I have no connection?</b>\nLog your drinks on the website: it opens without a connection too, if you've signed in on the same device before, and the drinks are saved with the right times. A message to me gets its time only when it leaves your phone.",
      },
      ryhmat: {
        button: "Groups",
        title: "FAQ: Groups",
        text:
          "<b>How do I join or leave a group?</b>\nWrite /moro in the group to join it. Write /poistu to leave. If you leave the Telegram group or are removed from it, you're also removed from the group's lists (in big groups reliably only if the bot is an admin of the group). Once you've joined, your level shows e.g. with /promillet.\n\n<b>I imported my old data, do I need to say /moro again?</b>\nNo, if you also imported groups.csv: you're added by yourself to those old groups you're still in, when the new bot is used there.\n\n<b>Why do everyone's permilles drop at the same rate on the /kuvaaja chart?</b>\nPermilles describe the share of alcohol in the blood of the whole body. Alcohol burns faster in heavier people, but they also have about that much more blood. So permilles drop at roughly the same rate for everyone.\n\n<b>What does /yhteenveto tell?</b>\nA summary of the night for the next morning: a chart, the number of drinks and standard drinks, the busiest hour and, if at least three people drank, the drinks at least two of them had (not who drank what). A night starts at 12:00 and runs until 12:00 the next day. Before 18:00 the command tells about the night before, from 18:00 on about the current one.\n\n<b>Does Bläkkiskili store the group's messages?</b>\n<b>No.</b> In a group the bot only sees the commands meant for it.",
        web: "\n\n<b>Can I hide my name from the screen link?</b>\nYes. With a group's screen link, the members' names and permilles can be shown on a TV or other shared screen. Send me /nimeton in a private chat to choose, group by group, whether you appear there as Nimetön 1, 2, … (anonymous; your permilles still show) or not at all. The group isn't told, and you can also choose on the group's page on the website.\n\n<b>Can I see my web group's permilles in the bot?</b>\nYes. Send me /start in a private chat and choose <b>Web</b>, then <b>Groups</b>. The groups made on the website are there.",
      },
      koodi: {
        button: "Code",
        title: "FAQ: Code",
        text:
          "<b>How is Bläkkiskili made?</b>\nBläkkiskili is written in TypeScript on the Bun runtime with the grammY library, with SQLite as its database. It's based on Joonas Ulmanen's (@ultsi) original Bläkkisvuohi (https://gitlab.com/ultsi-projects/blakkisvuohi), but isn't maintained by its author. Bläkkiskili is licensed under GPLv3 or any later version.{source}{version}{maintainer}",
      },
    },
    privacy: {
      button: "Privacy",
      title: "Help: Privacy",
      summary:
        "<b>Controller</b>\n{controller}\n\n<b>In short</b>\n- For the estimates, your weight, height, sex and the drinks you log are stored, along with your nickname and identifiers (weight, height, sex, names and identifiers encrypted)\n- Groups you join (/moro) see your name, your estimate and your number of standard drinks. Your breathalyser readings and morning notes are shown only to you\n- Data on alcohol use is health data, so it is processed on the basis of your explicit consent (GDPR, art. 6(1)(a) and 9(2)(a)), which you give by accepting the terms of use. You can withdraw it by deleting your account\n- The data is kept until you delete it or your account.{retention}\n- The server is in Finland, and the encrypted backups are in the EU\n\n<b>Your rights</b>\n/tiedot gives you all your stored data, and Settings → Delete account deletes it at once. You can ask the maintainer to correct it or to restrict its processing. You can also lodge a complaint with the Office of the Data Protection Ombudsman (tietosuoja.fi).\n\n<b>The full privacy notice</b>\n{url}",
      prev: "« Previous",
      next: "Next »",
      command_usage:
        "\n\n<b>The bot's command statistics</b>\nFor commands, only the name and the number of uses are counted, not the user, the group, what was given to the command or the message's content. Separately, a group is marked with the evenings when one of the bot's group commands was used in it or its page or screen was opened: only the date, not who used it or what, until the group is deleted.\n\nLikewise, finished product searches (a search sent or a result chosen) and barcode lookups are counted per day by where the search was made and how it ended, but not the search words, the barcode or the user.\n\nRequests made with API tokens are counted per day by what was asked for (for example the estimate) and whether it succeeded, but not the token or the user. The admins also see how many tokens there are and how many accounts have used one lately, but not whose.\n\nThe admins also see the most logged drinks by name and number of logs, but only drinks at least three different users have logged, and not who drank them.\n\nFrom the logged drinks and the days people joined, the admins see totals of how many have logged drinks and come back later, and how many groups are in use, but not who, or the groups' names. Of the groups that have brought the most new users, they see only the platform, the month the group was created and the numbers. When an account is deleted, only the number of deleted accounts is stored, by the month of joining and of deletion.",
      text:
        "<b>Controller</b>\n{controller}\n\n<b>What data is collected?</b>\n- The username and full name set in Telegram, and a name you type yourself, if you give one (encrypted)\n- A hash (HMAC) of the identifiers of your Telegram account and of the other services you link to your account, and the identifiers encrypted for sending messages\n- Weight, height and sex (encrypted)\n- The language the bot and the website use with you (Finnish, English or Swedish): Finnish at first, and you can change it in the settings. If it differs from your Telegram's language, the bot sets your Telegram chat's command list in it\n- The alcohol amounts, names (your mixed drinks' too) and times of drinks, estimated energy and Alko's product number, unencrypted\n- Favourite drinks (name, alcohol amount, energy and any product number)\n- Your own mixed drinks (name, the parts with their amounts, strengths, energy and product numbers, if any, and the alcohol and energy worked out from them; the name and the parts encrypted). Only you see the recipes\n- If you note on the website how you felt the morning after drinking, the note (from fresh to awful) encrypted, and the night's date. Only you see your notes, not groups, screen links or the admins. The night's standard drinks and peak estimate are worked out from your drinks when you open the page, and aren't stored. If you skip the question on the home page, that is noted only in your browser's storage. Nothing asks by notification or message\n- In a barcode lookup, only the barcode's number is sent to Alkometriikka (and through it to Alko). Photos are not stored\n- If you add a product Alko doesn't know for a barcode, its details (barcode, name, size, strength, energy) are shown to everyone and are not sent to Alkometriikka. Your account records that you added it, so that you can edit it. The admins see the adder's name and can verify the account, and then the adding isn't limited. The product stays for others even if your account is deleted\n- An error report on a user-added product is stored linked to your account, its message encrypted, until an admin handles it, for at most 90 days. The admins see the message and the product, but not who reported it\n- If an admin restricts the use of your account because of misuse, your account records what the restriction covers and when it ends (no reason is stored). The record is deleted when the restriction ends\n- Hashes of your groups' identifiers, and the groups' names encrypted (the Telegram group's title, updated when the bot is used in the group or the title changes)\n\nGroup messages, phone numbers or other data are not stored.\n\n<b>Basis and retention</b>\nData on alcohol use is health data, so it is processed on the basis of your explicit consent (GDPR, art. 6(1)(a) and 9(2)(a)), which you give by accepting the terms of use. You can withdraw it by deleting your account.\n\nThe data is kept until you delete it or your account.{retention}\n\nIf you leave registering, or another step the bot asks for, unfinished, what you had typed is kept encrypted and deleted about a day later.\n\n<b>Can I get or delete my data?</b>\nYes. /tiedot or Settings → Download my data gives you all your stored data in a zip archive, as pages to browse and as JSON files. /data is a CSV export compatible with the old Bläkkisvuohi.\n\nSettings → Delete account deletes everything about you at once.\n\nYou can ask the maintainer to correct the data or to restrict its processing. You can also lodge a complaint with the Office of the Data Protection Ombudsman (tietosuoja.fi).\n\nSettings → Old drinks: you can choose to have your drinks, breathalyser readings and morning notes older than 14 months or 2, 3 or 5 years deleted automatically within a few days. Your choice is stored.{calibration}{discord}{web}\n\n<b>Backups and location</b>\nThe server is in Finland (UpCloud, Helsinki). The encrypted backups are in Cloudflare's EU storage (R2), and deleted data disappears from them too in about three months.",
    },
  },

  privacy_logins: {
    methods: { telegram: "Telegram", discord: "Discord", google: "Google", microsoft: "Microsoft", github: "GitHub", passkey: "a passkey" },
    oidc: "\n\nWhen you sign in with {providers}, the service tells the site only your account's identifier, of which a hash (HMAC) is stored, as of the Telegram identifier. Your email address, name or picture are not asked for or stored. {providers_subject} sees that you signed in to Bläkkiskili.",
    discord:
      "\n\nWhen you sign in with Discord, Discord returns your profile's basic details. Of them the site uses only your account's identifier, and stores a hash (HMAC) of it and an encrypted copy as a contact for a possible later Discord message; your name, picture or email address are not stored. Discord sees that you signed in to Bläkkiskili.",
    github:
      "\n\nWhen you sign in with GitHub, the site asks for no permissions, and GitHub returns the details of your public profile. Of them the site uses only your account's numeric identifier, of which a hash (HMAC) is stored, as of the Telegram identifier; your username, name, picture or email address are not stored. GitHub sees that you signed in to Bläkkiskili.",
    passkey: "\n\nFor a passkey, its public key, its identifier and when it was created and used are stored. The private key stays on your device or in your password manager.",
    account:
      "\n\nFor an account created on the website, the nickname you choose is stored encrypted instead of a Telegram name. Without a {chat_logins}, the warning before deletion can only be sent as a browser notification, if you have turned notifications on in the settings; otherwise such an account is deleted without a warning when it hasn't been used for {days} days.",
    or: " or ",
    chat_logins: { telegram: "Telegram login", both: "Telegram or Discord login" },
    account_forever: "\n\nFor an account created on the website, the nickname you choose is stored encrypted instead of a Telegram name.",
    local:
      "\n\nThe site can also be used without an account. Then the nickname, weight, height, sex, drinks, favourites and mixed drinks are stored only in your browser's storage on this device, and nothing of them is sent to the server. Product search words and the number of the product chosen go to the server, but they aren't linked to you. How many browsers start using the site without an account, use it that way during a day and move their data to an account is also counted, as daily numbers without anything about the user. Your browser's storage only notes the day it was last counted. If the browser's data is cleared, the data is lost. Some browsers, such as Safari, may also delete it by themselves if the site isn't opened for a week. When you move the data to a web account, the drinks, favourites and mixed drinks are sent to the server and removed from the device once the server has received them. Anything the account doesn't accept stays on the device.",
  },

  privacy_controller: {
    named: "The controller of Bläkkiskili is its maintainer {who}.",
    contact: " On privacy matters you can contact them on Telegram: {handle}.",
    contact_email: " On privacy matters you can contact them by email: {email}.",
    contact_both: " On privacy matters you can contact them by email ({email}) or on Telegram ({handle}).",
    unnamed: "The controller of Bläkkiskili is its maintainer.",
  },

  privacy_discord:
    "\n\n<b>Discord</b>\nThe Discord bot stores the same data as Telegram: a hash (HMAC) of your Discord account's identifier and the identifier encrypted, so that the bot can send you direct messages (warnings before deletion, announcements and messages from the maintainer). Announcement messages can be turned off in the settings. If direct messages from the bot aren't allowed, the message doesn't arrive.\n\nYour Discord username and display name are stored encrypted and updated when you use the bot, join a server's group on the website or your membership is checked; in server groups you are shown by them, even if Telegram is linked to your account.\n\nWhen /moro is said on a server for the first time, the server becomes a group, like a Telegram group: a hash of the server's identifier and the identifier and the server's name encrypted are stored for it. Membership is checked with Discord, and those who have left the server are removed from the group. The group's lists and charts are shown on the server to everyone who reads the channel.\n\nDiscord sees the commands, what you give them and the bot's answers, since they go through Discord.\n\nA group member's permilles can also be seen on the server from the menu of their name (Promillet): the person asking sees the same line as in the group's list, and nothing about a server member who hasn't joined the group.\n\nDiscord tells Bläkkiskili when the app is added to a server or a Discord account or removed from an account; only the numbers of additions and removals are stored. When you remove Bläkkiskili from Discord's authorized apps, the website sessions you signed in to with Discord end.{user_install}{activity}",
  privacy_discord_user_install:
    "\n\nYou can also add Bläkkiskili to your own Discord account: then your own commands work on other servers and in group chats too. There the answers are shown only to you, and those don't become groups.",
  privacy_discord_activity:
    "\n\nThe Discord Activity shows the names and permilles of the members of the server's group to everyone who opens it in a voice channel; members shown anonymously on screens are shown as Nimetön, and those who left themselves off screens aren't shown at all.\n\nFor the Activity, Bläkkiskili gets from Discord only your account's identifier, to check that you are in the Activity. Its hash is kept for the Activity's sign-in (an hour), so that you can add drinks to your own account from the Activity. Discord sees the use of the Activity, and the page goes through Discord's servers.",

  // Part of privacy_web with GROUP_EVENTS.
  privacy_group_events:
    "\n\nThey can also give the group's event a start and an end. Members see the times and can save them to their calendar, and the group's screens show the start for a day before it. If whoever sets the times so chooses, everyone who has a quick invite to the group also sees them, on its page and in print.\n\nAfter the event members see a recap with, without names, the number of drinks and standard drinks, how many drank, the drinks hour by hour, the busiest hour and the drinks at least two had. It counts the present members' drinks during the event, also those logged before joining, and is shown only if at least three members have logged drinks. The recap isn't stored, but a member can share a picture of it with the group's name. The group's screens show the recap for two hours after the event, without the drinks of members who don't appear on screens at all.",
  privacy_web:
    "\n\n<b>Website</b>\nYou sign in to the website with {methods} or with the bot's /web link.{logins}\n\n<b>The bot's app in Telegram (Mini App)</b>\nWhen you open the site in Telegram as the bot's app (Mini App), signing in is automatic: Telegram gives the page your Telegram account's basic details signed (identifier, name, username and language), of which only the identifier is used for signing in. If you create an account in the app or by signing in to the site with Telegram, your Telegram username and full name are stored in it encrypted, as in the bot; nothing else of these details is stored.\n\nIn the app, files (for example downloading your data) are downloaded through Telegram: the server keeps the file in memory for at most five minutes behind a random link, which Telegram fetches. When you share a chart to Telegram in the app, the bot sends the picture to Telegram in your private chat, deletes it from there at once and prepares a message of it, which Telegram sends to the chat you choose.\n\nIn the app a QR code can be read with Telegram's own reader: Telegram gives the page only the code's text.\n\n<b>Session and cookies</b>\nSigning in stores a session: a random identifier, hashed, which expires in 30 days if you don't use the site, and in 90 days at the latest. The session also records when you last signed in or confirmed your sign-in, and with which passkey, if you used one. You are asked to confirm before downloading your data, deleting your account, changing its sign-in methods and creating an API token. When a sign-in method is added or removed, you are sent a message about it. IP addresses are not stored on disk. The site works through Cloudflare, which sees the traffic (for example your IP address) and may log it.\n\nThe site uses only cookies it needs to work: for signing in and for keeping an opened screen link open. There is no tracking and there are no ads.\n\nThe sign-in method you used last is kept only in your browser's storage, so that it is shown first on the sign-in page, and so is the site's language, so that the page opens in it before you sign in. Your browser's storage also keeps other things that make the site easier to use, for example the theme you chose, a screen's settings and the groups you opened last, which are forgotten when you sign out.\n\n<b>API tokens</b>\nIn the settings you can create an API token, with which a program of your own can read your estimate, your drinks (names, amounts and times), your favourites and the drinks you have made from parts, or only your estimate and its curve, if you choose so. If you allow it when creating the token, it can also log drinks to your account and take back those it logged, add and remove favourites, or add new products for everyone to use. A token can't change or delete anything else and doesn't show your groups' data. Whoever you give the token to sees this data until the token expires or you delete it.\n\nOf a token, a hash, the name you give it (encrypted), what it may read and do, and the times it was created, expires and was last used are stored. It expires in a year at the latest, and an expired token is deleted 30 days after it expired. When a token is created, you are sent a message about it, and again a week before a token that has been used expires.\n\n<b>Installed app and usage counts</b>\nIf you install the site as an app (on your phone's home screen or on a computer), your session records when it was last opened as an app: of this the maintainer sees only how many accounts use the installed app. The record goes with the session.\n\nHow often the install prompt is shown, the choices made in it and the installs are counted as daily numbers without anything about the user.\n\nThe year review's numbers are worked out from your drinks when you open it and aren't stored; how often a review, your own or a group's, is opened, watched to the end and shared as a picture is counted the same way, as daily numbers without anything about the user or the group, and your browser's storage only notes that you've seen it and that it has been counted.\n\nIf you come to the site signed out from a Bläkkiskili link on another site (for example a notice on Alkometriikka), the visit and an account created during it are counted the same way, as daily numbers without anything about the user. Which link it was is carried along only for the visit and while you create the account, and isn't stored in your account or your browser.\n\nYour browser measures how fast the site opened and answered your taps, and how much the page moved by itself, and sends the numbers to the server without anything about the user. With them go only the type of page, not its address, and whether the window is as narrow as a phone's. Of the numbers only daily counts are stored, for example how many times the site opened in under two seconds.\n\nThe days you have used the site, and when you closed the prompt, are kept only in your browser's own storage for timing the prompt, and aren't sent to the server.\n\n<b>Drinks on your device</b>\nA drink you log is kept in your browser's storage (the drink, the time it was logged and a random identifier) until it has been sent; if there's no connection, it is sent when the connection returns. The identifier is stored with the drink, so that the same drink isn't logged twice, and a deleted drink's identifier alone is kept for at most nine days, so that the drink doesn't come back to the log. Waiting drinks are sent only to the same account, and they are removed from the device when you sign out or delete the account.\n\nSo that the site opens and the estimate works without a connection, your browser's storage also keeps a copy of your data while you are signed in: your name and settings, weight, height and sex, your own calibrated model if you have one, the last three days' drinks and the latest drink, favourites and mixed drinks. The copy isn't encrypted, so someone using your device's browser can see it. It is deleted when you sign out or delete the account, or when the site notices that your session has ended, and a copy over 30 days old isn't used. The bot's app in Telegram makes no copy.\n\nIf you turn on the number of drinks on the installed app's icon in the settings, the night's number of drinks shows on your device's home screen to everyone who sees it; the choice is kept only in your browser's storage.\n\n<b>Pictures, camera and sharing</b>\nAlko's product pictures, Telegram groups' pictures and Discord servers' icons are fetched through the site's server, so your browser doesn't contact Alko, Telegram or Discord for them. Pictures are not stored on disk.\n\nThe barcode and QR code reader uses the camera or a picture only in your browser: only the barcode's number or the QR code's invite is sent to the server.\n\nWhen you share an Alko or Alkometriikka product link, a barcode, a picture of a barcode or text to the installed app, it is read in your browser: only the product number, the barcode's number or the search words are sent to the server, as when searching yourself. A shared picture waits to be read only on your device and is deleted as soon as it's read; if the app wasn't running yet and the share ends up on the server, the picture isn't read or stored. A shared invite link opens the invite's page, like opening the link.\n\n<b>Notifications and announcements</b>\nYou can turn on browser notifications in the settings: then your browser's push service address and encryption keys are stored encrypted in your account, so that you can be sent a warning before your account is deleted, word of changes to its sign-in methods, and Bläkkiskili's announcements. The notifications go through the browser's push service and aren't used for anything else; you can turn them off at any time.\n\nWhich announcements you have already seen is stored in your account, so that each is shown only once, and so is whether announcements are sent to you as messages (on Telegram, Discord or as a notification) or shown only when you use the bot or the site. If an announcement can't be delivered any way (for example, you have blocked the bot), that is noted so it isn't sent again.\n\n<b>Error reports</b>\nIf the page hits a program error, your browser sends the server a description of the error (the error message, the place in the site's code and the type of page, not the address, your account or anything you typed). The same is done if your browser stops the site's own code from doing something because of the site's security settings: what was stopped, and which site it would have come from. The reports are passed on to the admins on Telegram or Discord to fix the fault, and they aren't stored.\n\nA problem report or an idea you send from the settings is stored linked to your account and encrypted until an admin handles it, for at most 90 days. It includes the technical details shown on the form (the site's version, your browser, screen size, language and whether you opened the site as an app), unless you leave them out. The admins see the message and the technical details, but not who sent them.\n\n<b>Admins</b>\nAn admin can look your account up by your Telegram or Discord identifier, and sees its name, sign-in methods and restrictions. Lookups and restrictions are told to all admins in a message that says which admin did what, but not whose account it was.\n\n<b>What groups see</b>\nGroup members see each other's chart names, estimates and numbers of standard drinks, and /yhteenveto shows the group by name the night's drinks at least two members had, and how many had each, if at least three members drank (not who drank what). A member of a web group can also see the group's names, permilles and standard drinks in the bot's menu (Web → Groups), and they then reach that member through Telegram or Discord.\n\nA group's year in review on the website shows its members the group's year as shared numbers without names: for example the number of drinks and standard drinks, the night the most members drank, the time of the year's latest drink and the drinks at least two members have had. It counts the present members' drinks of the whole year, also those logged before joining the group, and is shown only if at least three members have logged drinks. In a small group the numbers may still give away who is behind them. The numbers aren't stored, but a member can share the summary as a picture with the group's name on it.\n\nIn the morning the group's page also shows its members the previous night's chart and the same numbers and drinks as /yhteenveto.\n\nThe owner and admins of a web group can write a notice on the group's page, stored encrypted and without who wrote it. Members see it and, if the writer so chooses, so does everyone who sees the group's screens.{events}\n\n<b>Screen links</b>\nA <b>screen link</b> can be created for a group, for example for a TV or another shared screen (in a group created on the web, the owner, the admins and the inviters can create it): whoever has the link sees the names and permilles of the group's members without signing in, until the link expires (in at most 7 days) or is revoked. A quick invite's QR code can also be chosen for the screen, and anyone who sees the screen can join the group with it. The link can be revoked by whoever created it, by the owner or an admin of a group created on the web, or by an admin of the Telegram group.\n\nWhoever created the link, and the owner and admins of a group created on the web, can control the open screen from the group's page. The choices (language, theme, colour, text size, standings, hidden names and sounds) and their times are stored with the link, without who made them, and go when the link does.\n\nEveryone can choose to be shown anonymously on screens or to leave themselves off them entirely (on the group's page, or in a private chat with the bot with /nimeton).\n\n<b>Quick invites</b>\nThe owner, admins and inviters of a web group can create a <b>quick invite</b> (other members don't see its link): a link to join, whose holder sees the group's name, the number of members and the name of whoever created the invite (not if they are shown anonymously on screens or not at all), and can join the group with their account until the invite ends or is revoked by whoever created it or by the group's owner or an admin. Its creator chooses when it ends (in at most a year) or that it stays valid until revoked; it also ends when its creator leaves the group or deletes their account, unless the group's owner or an admin has taken it over.\n\nHow many people have joined with an invite is stored, but not who they were. A name given to an invite is seen only by those who can create invites, and is stored encrypted.\n\nThe same details show in the link's preview, which for example WhatsApp, Telegram or Discord fetch when the link is shared (Telegram and Discord fetch it from their own servers). When you share a quick invite to Telegram in the bot's app (Mini App), the bot prepares an invite message for Telegram (the group's name, the link and how long it's valid), which Telegram sends to the chat you choose.\n\nA quick invite also ends and its creator's screen links are revoked if they lose the inviter's role.\n\n<b>Telegram groups and Discord servers</b>\nThe group's page and screen link show the Telegram group's picture or the Discord server's icon. For the Telegram group's picture, and because admins are recognised by asking Telegram, the group's Telegram identifier is stored encrypted when the bot is used in the group.\n\nWith it the bot also tells the group once a year that its year in review is ready. The message has none of the group's numbers, and anyone in the group can turn these messages off with the button under it.\n\nA Telegram group or Discord server whose group already exists can also be joined from the group's page (for example from the QR code on a screen) without the /moro command: then Telegram or Discord is asked whether that login of yours is in the group or on the server, and only then are you added. The question carries only the group's or server's identifier and your own login's identifier, and of the answer only your names on that platform are stored, encrypted, when you join the group.\n\n<b>Group roles and management</b>\nThe owner of a group created on the web can make members admins and inviters, and admins can make inviters. The role is stored with the membership, it goes with the membership, and the group's members see each other's roles.\n\nIf you arrange your list of groups yourself, the order is stored with your memberships too, and only you see it.\n\nThe owner can remove anyone from the group, an admin anyone but the owner and the admins.\n\nThe name of a group created on the web is stored encrypted.\n\nAn admin of Bläkkiskili can raise a web group's member limit, for example for a big event. They find the group with a link to its page or a quick invite, and then see the group's name, number of members and member limit on the admin page, but not its members. Groups whose limit has been raised are shown there with the same details to all of Bläkkiskili's admins.",

  privacy_cast:
    "\n\n<b>Casting to a screen (Google Cast)</b>\nWhen you open the page from which a screen link is cast to a TV or another screen, or the settings of a cast that is on, your browser loads Google's Cast software from Google's servers, and so does the screen. Google then sees, for example, your IP address and the device's details and processes them under its own terms.\n\nThe screen link's key and the settings you choose for the screen (language, theme, colour, text size, QR code, hidden names, sounds and OLED saver) are passed to the screen over the Cast connection, and the screen tells its settings and the identifiers of the group and screen link it shows the same way.\n\nThe screen link made for a cast started from the group's page is revoked when the cast ends, at the latest about 15 minutes after it. On the site's other pages, Google's software isn't loaded.",

  privacy_spotify_test:
    "<b>Spotify test</b>\nYou are in a test where a group's screen can play music from Spotify. Only the testers see this part. For it, the server's settings have the number of your Telegram or Discord account until the test, or your part in it, ends.\n\nWhen you connect Spotify, you sign in on Spotify's page, and your browser loads the player and the cover pictures from Spotify's servers. Spotify then sees, for example, your IP address, the device's details and the music you listen to, and processes them under its own terms. The group's names, drinks and permilles aren't sent to Spotify.\n\nThe keys Spotify gives are kept only in your browser's open tab, until you close it or disconnect, and aren't sent to Bläkkiskili's server. The same goes for a Jam invite you paste on the screen. Your playlists are fetched to your browser when you open the music chooser, and their names are then visible on the screen. They aren't sent to Bläkkiskili's server. When you search for songs, your browser sends the search words straight to Spotify, and for the queue and playing you give permission to see and control the playback and queue of your Spotify account. The queue's songs are visible on the screen when you open it. The screen also shows, and can control, music playing on your other Spotify devices, and the devices' names are visible when music plays on them or you open the list of devices. A private session on Spotify isn't shown. The player also requires permission to your Spotify account's email address and subscription details, but Bläkkiskili doesn't fetch them. You can withdraw the permission in your Spotify account's settings.",

  privacy_calibration:
    "\n\n<b>Breathalyser readings</b>\nYou can store breathalyser readings (/mittaus or the website's Kalibrointi page) to compare them with the estimates. A reading stores the time and, encrypted, the value and the unit, the breathalyser's maker and model (if you tell them), the notes and your weight, height and sex at the time it was added.\n\nThe readings are shown only to you, not to groups, on screen links or to the maintainer. The server's maintainer can technically read them like your other data, since they have access to the database and the encryption key.\n\nIf you take a personal calibrated model into use, your account stores your choice and the figures computed from the readings (encrypted) and when they were taken into use (so that earlier estimates don't change), until you delete your account. Your permilles are then calculated with the model everywhere, in groups and on screen links too. Signing up for research (on the website) is voluntary, not on by default, and can be withdrawn at any time. Only the version of the text accepted and the time are stored of it. At the moment no research data is collected, and your data isn't transferred or disclosed anywhere.",

  research_consent: [
    "Signing up for research is voluntary and separate from your own readings. It isn't on by default, and it doesn't affect how you can use Bläkkiskili.",
    "At the moment no research data is collected. Only the fact that you signed up, the version of this text and the time are stored. Your readings or other data aren't transferred or disclosed anywhere.",
    "If data collection starts, the intention is to take only what is needed to compare the readings, without names or identifiers: the value and unit, the breathalyser's model, the drinks' alcohol amounts and times relative to the reading (no dates), rounded weight and height, sex, and the estimates and how they were calculated. The data would be used to evaluate and improve how the estimates are calculated, and results would be published only as summaries.",
    "Before anything is collected, the exact terms of the collection (for example who processes the data, where and for how long it is kept) are told in a new version of this text, and you are asked again. This sign-up alone doesn't allow collecting any data. Readings stored earlier aren't moved into the data without separate consent.",
    "You can withdraw your sign-up at any time on this page, and the record of it is then deleted. Your own readings stay in your account until you delete them.",
  ],

  terms_where: " and on the website {url}",
  terms:
    "<b>Terms of use</b>\n\nThese terms apply to Bläkkiskili's bots and website. By using Bläkkiskili you have accepted them. Bläkkiskili's main purpose is to estimate the amount of alcohol in the body. Bläkkiskili may change or stop at any time. You must be over 18 to use Bläkkiskili. Bläkkiskili's developers and maintainers are not responsible for any direct or indirect harm that using the service may cause. Bläkkiskili is free to use.\n\nFor its features, such as estimating permilles, Bläkkiskili stores data about its users and uses it in its calculations. Data directly linkable to you is hashed or encrypted before it is stored. The data isn't sold or given to anyone for their own purposes. The providers needed to run the service process it only for that: the server and backup services, Cloudflare, which carries the website's traffic, and Telegram and Discord, through which the bot's messages go. Your data is also seen by those you show it to yourself: the members of your groups and the viewers of screen links and of the Discord Activity. The privacy notice tells more about this. You can download your data with /tiedot or Settings → Download my data and delete it at any time in the settings.{retention}\n\n<b>Shared content</b>\nThe products you add for barcodes are shown to all users, and they stay for others even if you delete your account. Don't write offensive content or other people's personal data in products, group names or other text others see; the admins can remove such content. Whoever creates a screen link or a quick invite is responsible for whom they share it with: the holder of a screen link sees the names and permilles of the group's members, and the holder of a quick invite can join the group. Revoke the link if it ends up in the wrong hands.\n\nThe estimates Bläkkiskili gives are estimates, and you can't fully rely on them in any case. The estimates, or comparing them with breathalyser readings, don't tell whether you are fit to drive or whether driving is safe or legal. Follow the law when you use alcohol.\n\nThese terms may change at any time without separate notice. The latest terms can always be read with the bot's /terms command{where}. The Finnish version of these terms is the one that applies.",

  retention:
    " The account and all its data are deleted automatically if Bläkkiskili hasn't been used for {months} months. You get a warning about it in a private message or as a browser notification {warn_days} days in advance.",

  inactivity_warning:
    "🐐 <b>Bäää!</b> You haven't used Bläkkiskili for {months} months, so your account and all your data will be deleted in {warn_days} days.\n\nIf you want to keep your account, use the bot, for example with /start. You can download all your stored data with /tiedot.",

  inactivity_push_title: "Bläkkiskili",
  inactivity_push_body:
    "You haven't used Bläkkiskili for {months} months. Your account and all your data will be deleted in {warn_days} days. If you want to keep your account, open Bläkkiskili.",
  inactivity_push_keep: "Keep account",
  inactivity_push_data: "Download data",

  group_year: {
    text: "🎉 <b>The group's {year} is ready</b>\n\nKili added up the group's year: the most shared night, the most shared drink and what kind of a bunch you are. No names are mentioned.\n\nOnly the group's members see it (join with /moro), and it's on the group's page until 14 January.",
    open: "🎉 Open the group's year",
    off: "🔕 No more of these messages",
    on: "🔔 Messages are off, turn on",
  },
  // To the admins: someone sent feedback from the website's settings (feedbackNotice in src/bot/admin.ts).
  feedback_admin: {
    problem: "🐞 <b>New problem report</b>\n\nRead it and mark it handled on the admin page:\n{link}",
    idea: "💡 <b>New idea</b>\n\nRead it and mark it handled on the admin page:\n{link}",
  },

  admin_notice: {
    message: "🛡 <b>Admin {name}</b>\n\n{actions}\n\nIf none of you did this, an admin's account is in the wrong hands: act at once (RUNBOOK, section 6).",
    find: "looked up a user's account on the admin page",
    find_none: "looked for a user on the admin page, but there was no account",
    restrict: "restricted a user's account: {scope}, {until}",
    lift: "lifted a restriction from a user's account: {scope}",
    scopes: { all: "the whole service", products: "products", reports: "error reports" },
    verify: "verified someone who adds products",
    unverify: "took back the verification of someone who adds products",
    find_group: "looked up a group by its link on the admin page",
    find_group_none: "looked for a group on the admin page, but there was none",
    group_limit: "set a web group's member limit to {limit}",
    product_edit: "edited a user-added product <b>{name}</b> (<code>{ean}</code>)",
    product_delete: "deleted a user-added product <b>{name}</b> (<code>{ean}</code>)",
    reports_cleared: "marked the error reports of <b>{name}</b> (<code>{ean}</code>) as handled",
    feedback_cleared: "marked a problem report or an idea as handled",
    more: "and {count} more",
  },

  // A way to sign in was added or removed (src/bot/loginnotice.ts), wherever it was done.
  login_change: {
    added: "🔐 A sign-in method was added to your account: <b>{login}</b>.{help}",
    removed: "🔐 A sign-in method was removed from your account: <b>{login}</b>.{help}",
    help: "\n\nIf you did this yourself, there is nothing you need to do. If you didn't, someone else may be using your account: open the site's settings, remove the sign-in methods you don't recognise, and sign out everywhere.",
    push_title: "🔐 Sign-in methods changed",
    push_body: {
      added: "A sign-in method was added to your account: {login}. If you didn't do this yourself, open the settings.",
      removed: "A sign-in method was removed from your account: {login}. If you didn't do this yourself, open the settings.",
    },
  },

  // A personal API token was made in Settings (src/bot/loginnotice.ts).
  api_token_created: {
    message: "🔑 An API token was created on your account: <b>{name}</b>.\n\n{can} If you did this yourself, there is nothing you need to do. If you didn't, someone else may be using your account: open the site's settings, delete the token and the sign-in methods you don't recognise, and sign out everywhere.",
    can_read: "It can be used to read your estimate, drinks and favourites without signing in.",
    can_read_estimate: "It can be used to read your estimate without signing in, but not your drinks.",
    can_log: "It can also log drinks and take back those it logged.",
    can_edit_favorites: "It can also add and remove favourites.",
    can_add_products: "It can also add new products for everyone to use.",
    push_title: "🔑 New API token",
    push_body: "An API token was created on your account: {name}. If you didn't do this yourself, open the settings.",
  },

  api_token_expiring: {
    message: "🔑 Your API token <b>{name}</b> expires on {date}. After that, the program using it stops working.\n\nIf you still need it, create a new one in the site's settings and put it in the program.",
    push_title: "🔑 API token expiring",
    push_body: "Your API token {name} expires on {date}. If you still need it, create a new one in the settings.",
  },

  announcement: "📣 <b>Announcement {date}</b>\n{text}",

  announcement_push_title: "📣 Announcement",

  about:
    "<b>Bläkkiskili</b> estimates your blood alcohol content from your drinks. It's based on Joonas Ulmanen's (@ultsi) original Bläkkisvuohi (https://gitlab.com/ultsi-projects/blakkisvuohi), but isn't maintained by the original author. Bläkkiskili is free software under the GPLv3 license or any later version.\n\nAlko's product data comes from <a href=\"https://alkometriikka.fi\">Alkometriikka</a>.{source}{version}{maintainer}\n\nTerms of use: /terms",

  commands: {
    moro: "Nurse your hangover in peace with the {chat_title} crew.",
    moro_register: "Register first with the button below. Once your account is ready, I'll add you to {chat_title}.",
    moro_joined: "I added you to {chat_title}.",
    moro_retry: "I couldn't add you to {chat_title}: write /moro there again.",
    poistu: "No more shared hangovers with the {chat_title} crew.",
    promillet_group: "<b>{chat_title}</b> levels:\nUser...‰ (standard drinks 12h/24h)\n\n{list}",
    promillet_item: "{name}... {permilles} ({std12h}/{std24h})",
    annokset_group: "<b>{chat_title}</b> levels:\nUser...standard drinks (total 12h/24h)\n\n{list}",
    annokset_item: "{name}... {standard_drinks} ({std12h}/{std24h})",
    nobody: "Nobody has been drinking. Yet.",
    list_title: "<b>Commands</b>",
    kuvaaja_title: "Permille chart feat. {name}",
    kuvaaja_empty: "Nothing to draw: nobody has been drinking lately. Yet.",
    yhteenveto: {
      title: "<b>{Weekday} night's summary</b>\n{chat_title} · from {date} 12:00",
      totals: "🍻 {drinks}, {standard_drinks} standard drinks, {people}",
      busiest: "⏰ Busiest hour: {hours}, {drinks}",
      top: "🏆 What most people had:",
      top_item: "• {name}: {people}",
      drink_one: "{n} drink",
      drink_many: "{n} drinks",
      person_one: "{n} drinker",
      person_many: "{n} drinkers",
      empty: "No drinks were logged in {chat_title} on {Weekday} night ({date}).",
    },
    adopted: "I brought {count} members of the old Bläkkisvuohi onto this group's lists.",
    stats_private:
      "In {day_count} days you've destroyed {grams} grams of alcohol, which equals {standard_drinks} standard drinks. On average you've had {avg} standard drinks per day.",
    stats_global_count: "{n} drinks",
    stats_global_grams: "{n} standard drinks",
    stats_unit_count: "in drinks",
    stats_unit_grams: "in standard drinks",
    stats_group:
      "Statistics:\n\nIn {day_count} days the group's members have destroyed {grams} grams of alcohol, which equals {standard_drinks} standard drinks. On average {avg} standard drinks have been had per day. On top of that, all users globally have logged {global} in total. Well done.\n\nTop 10 <b>{unit}</b>:\n\n{list}",
    laatta_confirm: "You're about to puke out the drink you had last ({name}, {created}). Are you sure?",
    laatta_cancel: "Puke cancelled.",
    whoami: "User {name}\nWeight: {weight}kg\nHeight: {height}cm\nSex: {gender}\nAccount created: {created}",
    data_reply: "Here's all the data linked to your account. You can import it back with /tuo.",
    gdpr_reply: "Here's all your stored data. Extract the zip and open index.html. The files are for viewing your data, not for importing them again like the old /data export.",
    data_too_many: "You've already downloaded your data {max} times within an hour. Try again later.",
    data_link: "Your data is downloaded from the website, so that the file doesn't stay in this chat: {link}\n\n{where}\n\nThe link works once and expires in {minutes} minutes. Don't share it: it gets into your account.",
    data_link_all: "On the page, press <b>Download</b> next to <b>Full data export</b>.",
    data_link_csv: "On the page, open <b>The old Bläkkisvuohi's CSV files</b> and press <b>Download my data</b>. You can import the zip back with /tuo.",
    data_link_app: "📥 Download in Telegram",
    data_none: "No data is stored for your account.",
    yhdista: {
      usage:
        "With this command you link this Telegram account to an account you created on another service. Create a link code in the settings there and send <code>/yhdista CODE</code> here.",
      done: "Linked! You can now use your account {name} from here too.",
      invalid: "The code is wrong or has expired. Create a new code and try again.",
      already_linked: "This Telegram account is already linked to this account.",
      has_account:
        "This Telegram account already has its own account, and accounts can't be merged. If you want to use the other account, download your data with /data and delete the account this Telegram login has in the settings.",
      platform_taken: "Another Telegram account is already linked to the account. Unlink it first in the account's settings.",
    },
    web: "This link signs you in to the website: {link}\n\nThe link works once and expires in {minutes} minutes. Don't share it: it gets into your account.",
    web_group: {
      text: "{chat_title}'s page on the web: {link}\n\nThe page is shown only to the group's members.{join} If you haven't signed in to the website yet, send me /web in a private chat to get a sign-in link. Then open this link again.",
      join: " Join the group first with /moro.",
      text_app:
        "{chat_title}'s page: {link}\n\nThe page opens in Telegram, and it's shown only to the group's members.{join} In a browser the page is {web_link}: sign in first by sending me /web in a private chat.",
    },
    admin_stats:
      "Statistics:\nThere are {users} users in total, {active14} active within 14 days and {active7} within 7 days.\nThere are {groups} groups in total, {groups14} active within 14 days and {groups7} within 7 days. All users have logged {drinks} drinks in total.\nTop 10:\n\n{list}",
    help:
      "Bläkkiskili helps you and your friends keep track of how drunk you are (read: your blood alcohol in permille). Start by sending me /start in a private chat.\n\nFirst create an account. Then you can start logging drinks from the /start menu. You can also add me to a group, and then /promillet shows the levels of everyone in the group. Each member must say /moro in the group to get on its list, though.{web}\n\nAll commands: /komennot",
    mittaus: {
      usage: "Add a reading: <code>/mittaus 0.45</code> (‰), <code>0.045 %</code> or <code>0.21 mg/l</code>. An earlier time: <code>/mittaus 0.45 23:10</code>.",
      web: " Editing and charts: the Kalibrointi page (/web).",
      disclaimer: "Neither figure tells whether you are fit to drive. Don't drink more for the sake of measuring.",
      saved: "Saved: <b>{reading}</b>{converted} at {time}.",
      converted: " (≈ {permilles}‰)",
      compared: "Estimate then: <b>{estimate}‰</b>, difference (estimate − reading) {difference}‰{relative}.",
      relative: " ({percent} %)",
      absorption: "The estimate was still rising.",
      elimination: "The estimate was falling.",
      no_drinks: "No comparison: there are no drinks in the 3 days before.",
      invalid: "I didn't understand the reading.",
      invalid_value: "The reading isn't valid: at most 5‰, 0.5 % or 2.5 mg/l.",
      invalid_time: "The time of the reading can't be in the future.",
      full: "You already have the maximum number of readings. Delete old ones on the Kalibrointi page.",
      summary_title: "<b>Breathalyser readings</b>",
      none: "No readings yet.",
      counts: "{count} readings, {comparable} comparable.",
      stats: "Estimate − reading: mean error {mean}‰, mean absolute error {mae}‰ ({n} readings).",
      too_few: "The statistics are shown from {min} comparable readings on.",
      latest: "<b>Latest</b>",
      line: "{date} reading {measured}‰, estimate {estimate}‰ ({difference})",
      line_no_drinks: "{date} reading {measured}‰, no comparison",
      model_active: "<b>Personal model in use</b> since {since}: alcohol ×{dose}, burn-off {rate}‰/h. Back to the default: /mittaus oletus",
      model_ready:
        "<b>Personal model ready:</b> alcohol ×{dose}, burn-off {rate}‰/h (default {default_rate}). Mean absolute error: default {cv_default}‰, personal {cv_calibrated}‰. Switch to it: /mittaus oma",
      model_no_better:
        "<b>The personal model</b> isn't better than the default yet (mean absolute error: default {cv_default}‰, personal {cv_calibrated}‰). Add readings from different drinking sessions.",
      model_waiting:
        "<b>Personal model:</b> suitable readings {samples}/{min_samples}, drinking sessions {sessions}/{min_sessions}. A suitable reading is taken when your permilles are already falling, at least {min_minutes} min after your last drink.",
      model_waiting_chosen: " It starts being used once it's ready.",
      model_try: " Try it anyway: /mittaus kokeile",
      model_trial_active:
        "<b>Personal model on trial</b> since {since}: alcohol ×{dose}, burn-off {rate}‰/h. It hasn't been confirmed yet. Back to the default: /mittaus oletus",
      model_on_trial:
        "The personal model is on trial from now on (alcohol ×{dose}, burn-off {rate}‰/h), in groups too. It hasn't been confirmed yet, and the figures change as you add readings. Earlier estimates don't change. Back to the default: /mittaus oletus",
      model_bound_low_dose:
        " <b>The readings are clearly lower than the estimates</b>, and the model can't correct the difference fully. The model repeats the breathalyser's errors, so check the drinks, the unit and the breathalyser. If you're unsure, stay with the default model.",
      model_bound_high_dose:
        " <b>The readings are clearly higher than the estimates</b>, and the model can't correct the difference fully. Check that all your drinks are logged.",
      model_bound_burn:
        " <b>The burn-off differs a lot from the estimate</b>, and the model can't correct the difference fully. Add readings from different nights.",
      model_on:
        "The personal model is in use from now on (alcohol ×{dose}, burn-off {rate}‰/h), in groups too. Earlier estimates don't change. The model repeats your breathalyser's errors. Back to the default: /mittaus oletus",
      model_off: "The default model ({algorithm} v{version}) is in use from now on. Earlier estimates don't change.",
      model_note: "\nPersonal model: alcohol ×{dose}, burn-off {rate}‰/h.",
    },
    help_web: "\n\nWith the website's screen link, the group's permilles can also be shown on a TV, for example. If you don't want your name or yourself on the screen, send me /nimeton in a private chat.",
  },
};

export const D_EN: DiscordStrings = {
  telegram_account: "Telegram account",
  discord_account: "Discord account",
  user404: "Create an account first with /tunnus (or from the menu: /start → Create account).",
  terms_required: "Accept the terms of use first: create your account again with /tunnus.",
  guild_only: "Use this command on a server.",
  rate_limited: "Slow down a bit: too many commands in a short time.",
  retry: "Try again",
  groups: {
    server: "Server",
    moro_already: "You're already on {chat_title}'s lists.",
    poistu_not_member: "You aren't on {chat_title}'s lists.",
  },
  import: {
    no_telegram:
      "The old Bläkkisvuohi's files are tied to a Telegram account. First link your Telegram account to your account (Settings → Linked services and /yhdista), or import the files on Telegram.",
    intro:
      "Import the old Bläkkisvuohi's files with <code>/tuo tiedosto:</code> either as a zip or one file at a time: first <b>user.csv</b>, then <b>drinks.csv</b> and, if you like, <b>groups.csv</b>. They only work for the same Telegram account they were downloaded with, so that Telegram account must be linked to your account.",
  },
  data_no_telegram:
    "CSV files in the old Bläkkisvuohi's format need a Telegram account, and none is linked to your account. You get all your data with /tiedot.",
  barcode: {
    usage: "Give the barcode's number (<code>/viivakoodi numero:</code>) or a photo of the barcode (<code>/viivakoodi kuva:</code>).",
    not_image: "The attachment isn't a picture.",
  },
  activity: {
    open: "🐐 Open the screen",
    unavailable: "The screen opens only on a server Bläkkiskili has been added to.",
  },
  member: {
    command: "Permilles",
    permilles: "<b>{chat_title}</b>\nUser...‰ (standard drinks 12h/24h)\n\n{line}",
    not_member: "{name} isn't on the lists of <b>{chat_title}</b>. The group is joined with /moro.",
    no_group: "The server has no group yet. It's made when someone says /moro.",
  },
  yhdista_usage:
    "With this command you link this Discord account to an account you created on another service. Create a link code in the settings there and give <code>/yhdista CODE</code> here.",
  help:
    "Bläkkiskili helps you and your friends keep track of how drunk you are (read: your blood alcohol in permille). My answers are shown only to you, except the server's shared lists.\n\nFirst create an account with /tunnus. Then you can log drinks from the /start menu or with /juoma, which also searches Alko's range. A server is a group of its own: /moro adds you to its lists, and /promillet shows the levels of everyone who has joined.\n\nAll commands: /komennot",
  forms: {
    search: { title: "Search Alko", query: "Product name (and an amount if you like)", placeholder: "karhu 50 cl" },
    amount: { title: "Other amount", amount: "Amount", placeholder: "33 cl" },
    custom_drink: { title: "Custom drink", drink: "Amount (cl) and strength (%)", placeholder: "33 4.7" },
    late: {
      title: "Late entry",
      hours: "How many hours ago did you start?",
      drinks: "Drinks: amount (cl) and strength (%)",
      placeholder: "33 4.7 33 4.7 4 40",
    },
    weight: { title: "Weight", weight: "Weight (kg)" },
    height: { title: "Height", height: "Height (cm)" },
    name: { title: "My own name", name: "Name (2–32 characters)" },
    register: {
      title: "Create account",
      weight: "Weight (kg)",
      height: "Height (cm)",
      gender: "Sex",
      terms: "I have read and accept the terms of use",
      terms_description: "The terms are above. Without accepting, no account is created.",
    },
    barcode: {
      title: "Barcode",
      number: "The barcode's number",
      photo: "Or a photo of the barcode",
      photo_description: "Only the barcode's number is read from the photo, and the photo isn't stored.",
    },
    product: {
      title_add: "Add product",
      title_edit: "Edit product",
      name: "Name",
      amount: "Size (cl) and strength (%)",
      amount_placeholder: "33 4.7",
      kcal: "Energy (kcal / 100 ml, optional)",
    },
    report: { title: "Report an error", message: "What's wrong with the product?" },
  },
};
