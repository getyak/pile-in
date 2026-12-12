import type { Locale } from "./locales.js";

export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";

/** A message whose wording depends on a count; `other` is always required. */
export type PluralMessage = {
  readonly other: string;
  readonly zero?: string;
  readonly one?: string;
  readonly two?: string;
  readonly few?: string;
  readonly many?: string;
};

export type Message = string | PluralMessage;

export type Catalog<Keys extends string = string> = Readonly<Record<Keys, Message>>;

/** One namespace in every shipped language. */
export type NamespaceCatalogs<Keys extends string = string> = Readonly<Record<Locale, Catalog<Keys>>>;

export type Namespaces = Readonly<Record<string, NamespaceCatalogs>>;

/** `namespace.key`, derived from the English catalog so a typo fails to compile. */
export type MessageIdOf<N extends Namespaces> = {
  [Namespace in keyof N & string]: `${Namespace}.${keyof N[Namespace]["en"] & string}`;
}[keyof N & string];

export type Params = Readonly<Record<string, string | number>>;
