import { Eye, EyeOff } from "lucide-react";
import { useState, type ChangeEvent } from "react";

export function PasswordField({
  name,
  label,
  autoComplete,
  value,
  onChange,
  required = true,
  minLength,
  describedBy,
  placeholder
}: {
  name: string;
  label: string;
  autoComplete: string;
  value?: string;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  required?: boolean;
  minLength?: number;
  describedBy?: string;
  placeholder?: string;
}) {
  const [visible, setVisible] = useState(false);
  const inputId = `cmp-password-${name}`;

  return (
    <div className="cmp-password-field">
      <label htmlFor={inputId}>{label}</label>
      <span className="cmp-password-control">
        <input
          aria-describedby={describedBy}
          autoComplete={autoComplete}
          className="cmp-form-control"
          id={inputId}
          minLength={minLength}
          name={name}
          onChange={onChange}
          placeholder={placeholder}
          required={required}
          type={visible ? "text" : "password"}
          value={value}
        />
        <button
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          className="cmp-password-toggle"
          onClick={() => setVisible((current) => !current)}
          type="button"
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </span>
    </div>
  );
}
