interface Window {
  csrf_token?: string;
  user?: string;
  full_name?: string;
  first_name?: string;
  user_image?: string | null;
  can_read?: string[];
  can_write?: string[];
  can_create?: string[];
  can_delete?: string[];
  can_submit?: string[];
  can_cancel?: string[];
  can_export?: string[];
  time_zone?: string;
  hr_staff?: boolean;
  interview_notes?: boolean;
  frappe_appointment?: boolean;
  frappe_comment_xt?: boolean;
  default_layouts?: Partial<
    Record<import("./data/layouts").LayoutPage, import("./data/layouts").Layout>
  >;
}
