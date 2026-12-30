// Every area of the website's texts. Add a new area module here.

import accents from "./accents.ts";
import admin from "./admin.ts";
import auth from "./auth.ts";
import calibrate from "./calibrate.ts";
import common from "./common.ts";
import errors from "./errors.ts";
import group from "./group.ts";
import groups from "./groups.ts";
import hangovers from "./hangovers.ts";
import home from "./home.ts";
import install from "./install.ts";
import layout from "./layout.ts";
import loading from "./loading.ts";
import log from "./log.ts";
import logbook from "./logbook.ts";
import mixes from "./mixes.ts";
import pages from "./pages.ts";
import parts from "./parts.ts";
import party from "./party.ts";
import products from "./products.ts";
import screen from "./screen.ts";
import settings from "./settings.ts";
import year from "./year.ts";

export const AREAS = { accents, admin, auth, calibrate, common, errors, group, groups, hangovers, home, install, layout, loading, log, logbook, mixes, pages, parts, party, products, screen, settings, year };

/** The texts of every area in one language. */
export type Texts = { [A in keyof typeof AREAS]: (typeof AREAS)[A]["fi"] };
