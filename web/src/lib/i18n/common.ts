import { messages } from "./messages.ts";

/** Words many pages share, and the date and time fields (#lib/components/ui/TextField.svelte). */
export default messages(
  {
    today: "tänään",
    tomorrow: "huomenna",
    yesterday: "eilen",
    field: {
      date_placeholder: "pp.kk.vvvv",
      time_placeholder: "tt.mm",
      open_calendar: "Avaa kalenteri",
      calendar: "Kalenteri",
      prev_month: "Edellinen kuukausi",
      next_month: "Seuraava kuukausi",
      weekdays: ["Ma", "Ti", "Ke", "To", "Pe", "La", "Su"],
      today: "Tänään",
      clear: "Tyhjennä",
    },
  },
  {
    today: "today",
    tomorrow: "tomorrow",
    yesterday: "yesterday",
    field: {
      date_placeholder: "dd/mm/yyyy",
      time_placeholder: "hh:mm",
      open_calendar: "Open calendar",
      calendar: "Calendar",
      prev_month: "Previous month",
      next_month: "Next month",
      weekdays: ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"],
      today: "Today",
      clear: "Clear",
    },
  },
  {
    today: "idag",
    tomorrow: "imorgon",
    yesterday: "igår",
    field: {
      date_placeholder: "dd.mm.åååå",
      time_placeholder: "tt.mm",
      open_calendar: "Öppna kalendern",
      calendar: "Kalender",
      prev_month: "Föregående månad",
      next_month: "Nästa månad",
      weekdays: ["Må", "Ti", "On", "To", "Fr", "Lö", "Sö"],
      today: "Idag",
      clear: "Töm",
    },
  },
);
