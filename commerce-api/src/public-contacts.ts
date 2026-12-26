type ContactSettings = {
  supportEmail: string;
  supportPhone: string;
  whatsappUrl: string;
  showSupportEmail?: boolean;
  showSupportPhone?: boolean;
  showWhatsApp?: boolean;
};

/** Keep hidden contact values out of public HTML and JSON while retaining invoice details. */
export function publicContacts<T extends ContactSettings>(settings: T): T {
  return {
    ...settings,
    supportEmail: settings.showSupportEmail === false ? "" : settings.supportEmail,
    supportPhone: settings.showSupportPhone === false ? "" : settings.supportPhone,
    whatsappUrl: settings.showWhatsApp === false ? "" : settings.whatsappUrl,
  };
}
