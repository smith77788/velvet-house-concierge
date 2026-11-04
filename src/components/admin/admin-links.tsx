import { createContext, useContext } from "react";
import { haptic, openExternal } from "@/lib/telegram";

/**
 * Jumps between admin sections: a profile, a request or a client mentioned
 * anywhere in the admin opens where it is managed, instead of being a name
 * the manager has to go and look up.
 */
export type AdminLinks = {
  /** Open a profile in the editor. */
  openProfile?: (profileId: string) => void;
  /** Open a client's conversation (the inbox chat). */
  openChat?: (clientId: string) => void;
};

const AdminLinksContext = createContext<AdminLinks>({});
export const AdminLinksProvider = AdminLinksContext.Provider;
export const useAdminLinks = () => useContext(AdminLinksContext);

/**
 * A profile's name that opens it: in the editor when this manager may edit
 * profiles, otherwise the guest page in a new tab.
 */
export function ProfileName({
  id,
  name,
  className = "",
}: {
  id: string | null | undefined;
  name: string;
  className?: string;
}) {
  const { openProfile } = useAdminLinks();
  if (!id) return <span className={className}>{name}</span>;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        haptic.tap();
        if (openProfile) openProfile(id);
        else openExternal(`/profiles/${encodeURIComponent(id)}`);
      }}
      title={openProfile ? "Открыть анкету" : "Как видит гость"}
      className={`text-start underline decoration-gold-line underline-offset-4 hover:text-brand-2 ${className}`}
    >
      {name}
    </button>
  );
}
