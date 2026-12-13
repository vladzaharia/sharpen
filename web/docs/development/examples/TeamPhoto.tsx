import { FileInput } from "@sharpen/ui";

export default function TeamPhoto() {
  return (
    <FileInput
      label="JPG, PNG or WebP up to 2 MB"
      name="photo"
      accept="image/jpeg,image/png,image/webp"
      maxBytes={2_000_000}
      validate={(file) => (file.size ? null : "The photo is empty.")}
      preview
    />
  );
}
