import { z } from "zod";
import { validateFullName } from "@/lib/profileValidation";

/** Same name rules as the Complete Profile form and the database. */
const nameRule = (v: string, ctx: z.RefinementCtx) => {
  const r = validateFullName(v);
  if (!r.ok) ctx.addIssue({ code: z.ZodIssueCode.custom, message: r.error ?? "Enter your real name" });
};

export const signInSchema = z.object({
  email: z.string().email("Please enter a valid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

export const usernameSchema = z
  .string()
  .min(3, "Username must be at least 3 characters")
  .max(30, "Username must be at most 30 characters")
  .regex(
    /^[a-z0-9](?:[a-z0-9._]{1,28})[a-z0-9]$/,
    "Use lowercase letters, numbers, underscore or period only",
  );

export const signUpSchema = z.object({
  fullName: z.string().superRefine(nameRule).optional(),
  username: usernameSchema,
  email: z.string().email("Please enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[a-z]/, "Password must contain at least one lowercase letter")
    .regex(/[0-9]/, "Password must contain at least one number"),
  confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords don't match",
  path: ["confirmPassword"],
});

export const profileSchema = z.object({
  full_name: z.string().superRefine(nameRule).optional(),
  username: usernameSchema.optional().or(z.literal("")),
  bio: z.string().max(500, "Bio must be less than 500 characters").optional(),
  location: z.string().optional(),
  website: z.string().url("Please enter a valid URL").optional().or(z.literal("")),
  linkedin_url: z.string().url("Please enter a valid URL").optional().or(z.literal("")),
  twitter_url: z.string().url("Please enter a valid URL").optional().or(z.literal("")),
  phone: z.string().optional(),
});

export type SignInFormData = z.infer<typeof signInSchema>;
export type SignUpFormData = z.infer<typeof signUpSchema>;
export type ProfileFormData = z.infer<typeof profileSchema>;
