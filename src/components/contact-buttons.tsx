import { t, type Lang } from "@/lib/i18n";
import { mailtoHref, telHref, waChatHref } from "@/lib/contact";
import { buttonVariants } from "@/components/ui/button";
import { ChatIcon, MailIcon, PhoneIcon } from "@/components/ui/icons";

/**
 * The one way to reach somebody from a list (`LinkRow`'s `aside`): a round button that calls them, or opens WhatsApp
 * when that is the only number they gave. Null when there is no number.
 */
export function callButton({ name, phone, whatsapp, locale }: { name: string; phone?: string | null; whatsapp?: string | null; locale: Lang }) {
  const call = telHref(phone);
  const href = call ?? waChatHref(whatsapp, null);
  if (!href) return null;
  const Icon = call ? PhoneIcon : ChatIcon;
  return (
    <a
      href={href} aria-label={`${t(call ? "contact.call" : "contact.whatsapp", locale)}: ${name}`}
      {...(call ? {} : { target: "_blank", rel: "noopener noreferrer" })}
      className={buttonVariants({ variant: "icon", className: "text-brand-ink" })}
    >
      <Icon />
    </a>
  );
}

/**
 * Ways to reach somebody: call, WhatsApp, email, in that order everywhere, and only the ones their record has (30 Dec
 * 2026, open request 48: six screens each drew their own). On a phone they share one row, so a card never wraps them
 * onto two. Nothing on the record draws nothing; the screen says what that means where it matters.
 */
export function ContactButtons({ name, phone, whatsapp, email, prefill, subject, variant = "secondary", locale }: {
  /** Whose they are, for a list with many of them. */
  name?: string;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  /** The message a chat opens with. */
  prefill?: string;
  subject?: string;
  /** Quiet in a list, where every row has them. */
  variant?: "secondary" | "ghost";
  locale: Lang;
}) {
  const ways = [
    { key: "call", href: telHref(phone), Icon: PhoneIcon },
    { key: "whatsapp", href: waChatHref(whatsapp, phone, prefill), Icon: ChatIcon },
    { key: "email", href: mailtoHref(email, subject), Icon: MailIcon },
  ].filter((w) => w.href != null);
  if (ways.length === 0) return null;
  return (
    <div className="flex gap-2 max-sm:[&>*]:flex-auto sm:flex-wrap">
      {ways.map(({ key, href, Icon }) => {
        const word = t(`contact.${key}`, locale);
        return (
          <a
            key={key} href={href!} aria-label={name ? `${word}: ${name}` : undefined}
            {...(key === "whatsapp" ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            className={buttonVariants({ variant, size: "sm", className: "min-w-0 max-sm:px-2" })}
          >
            <Icon className="shrink-0 text-base" />
            <span className="truncate">{word}</span>
          </a>
        );
      })}
    </div>
  );
}
