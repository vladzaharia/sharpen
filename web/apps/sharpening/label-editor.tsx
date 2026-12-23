import { useQuery } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import {
  type FormEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type LabelHeight,
  type LabelVariant,
  labelSize,
} from "../../../src/labels";
import type { Profile } from "../../../src/profiles";
import {
  ApiError,
  type LabelDetails,
  labelQuery,
  workspaceKey,
} from "../../client";
import { download } from "../../dashboard";
import { Identity, PlayerPicker } from "../../player";
import { accessRefused } from "../../query-client";
import { RowMenu, RowMenuItem } from "../../row-menu";
import {
  Button,
  ConfirmDialog,
  Failure,
  Field,
  Form,
  formData,
  Modal,
  Notice,
  Pending,
  toast,
} from "../../ui";
import { useWrite } from "../../use-write";
import { imageData } from "../office/team-logo";
import { stickerImage, usePrint } from "./label-print";

type EditorProps = {
  initialPlayer?: Profile;
  onClose: () => void;
  grind: boolean;
};

export function LabelWorkspace({
  guild,
  code,
  ...props
}: EditorProps & { guild: string; code: string }) {
  const label = useQuery({
    ...labelQuery(guild, code),
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
    retry: false,
  });
  const [version, setVersion] = useState(0);
  const details = label.data;
  const invalid =
    details &&
    (details.guildId !== guild ||
      details.label.code !== code ||
      (details.profile?.discord_id ?? null) !== details.label.profile_id ||
      !details.revision);
  if (!label.isFetchedAfterMount || !details || invalid)
    return (
      <Modal title={`Label ${code}`} onClose={props.onClose}>
        {label.isFetching ? (
          <Pending />
        ) : (
          <Failure
            error={label.error ?? new Error("Label unavailable.")}
            retry={() => void label.refetch()}
          />
        )}
      </Modal>
    );
  return (
    <LabelEditor
      key={version}
      {...props}
      data={details}
      error={label.error}
      pending={label.isFetching}
      reload={async (reset) => {
        const latest = await label.refetch({ cancelRefetch: false });
        if (!latest.isSuccess) return;
        if (reset) setVersion((value) => value + 1);
        return latest.data;
      }}
    />
  );
}

function LabelEditor({
  data,
  pending,
  error,
  reload,
  grind,
  initialPlayer,
  onClose,
}: EditorProps & {
  data: LabelDetails;
  pending: boolean;
  error: Error | null;
  reload: (reset?: boolean) => Promise<LabelDetails | undefined>;
}) {
  // The values the operator saw stay attached to the draft, even across a
  // background refresh. Only a successful save or explicit review replaces them.
  const [review, setReview] = useState(data);
  const { guildId, label, profile, revision } = review;
  const [player, setPlayer] = useState(profile ?? initialPlayer);
  const [name, setName] = useState(label.label);
  const [variant, setVariant] = useState<LabelVariant>("compact");
  const [size, setSize] = useState<LabelHeight>(1.25);
  const [copies, setCopies] = useState("1");
  const outputForm = useId();
  const [revoke, setRevoke] = useState(false);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<Error>();
  const [changed, setChanged] = useState(false);
  const form = useId();
  const sending = useRef(false);
  const live = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    live.current = new AbortController();
    return () => live.current?.abort();
  }, []);
  const write = useWrite(guildId, data.csrf, true);
  const sheet = usePrint();
  const dirty =
    name.trim() !== label.label ||
    (player?.discord_id ?? null) !== label.profile_id;
  const busy = saving || downloading || sheet.printing;
  const active =
    !profile?.registered_at ||
    (variant === "team" && !profile.team?.logo_emoji_id)
      ? "compact"
      : variant;
  const stale = changed || (!saving && data.revision !== revision);
  const preview = useQuery({
    queryKey: [
      ...workspaceKey(guildId),
      "label-preview",
      revision,
      active,
      size,
    ],
    queryFn: async ({ signal }) =>
      imageData(await stickerImage(review, active, size, signal, "light")),
    enabled: !dirty && !stale && !error && !pending && !saving && !revoke,
    refetchOnMount: "always",
    retry: false,
  });
  const failures = [preview.error, write.error, downloadError, sheet.error];
  const denied = failures.find(accessRefused);
  const rejected = failures.some(
    (failure) => failure instanceof ApiError && failure.status === 412,
  );
  const image = !dirty && !preview.isFetching && !preview.error && preview.data;
  const current = image && !busy && !pending && !stale && !rejected;
  async function save(event: FormEvent<HTMLFormElement>) {
    const fields = formData(event);
    if (
      !dirty ||
      !name.trim() ||
      sending.current ||
      busy ||
      pending ||
      stale ||
      rejected
    )
      return;
    sending.current = true;
    setSaving(true);
    const profileId = player?.discord_id ?? null;
    try {
      await write.mutateAsync({
        action: "label-assign",
        code: label.code,
        profileId,
        label: fields.get("label"),
        expectedProfileId: label.profile_id,
        expectedLabelRevision: revision,
      });
      if (live.current?.signal.aborted) return;
      const latest = await reload();
      if (live.current?.signal.aborted) return;
      if (
        !latest ||
        latest.label.profile_id !== profileId ||
        latest.label.label !== name.trim()
      ) {
        setChanged(true);
        return;
      }
      setReview(latest);
      setName(latest.label.label);
      setPlayer(latest.profile ?? undefined);
      toast(
        player && profileId !== label.profile_id
          ? "Label assigned."
          : "Label saved.",
      );
    } catch {
      // useWrite retains transport failures for a safe retry with the same ID.
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }
  async function revokeCode() {
    if (sending.current || pending || stale || rejected) return;
    sending.current = true;
    setSaving(true);
    try {
      await write.mutateAsync({
        action: "label-revoke",
        code: label.code,
        expectedLabelRevision: revision,
      });
      if (live.current?.signal.aborted) return;
      toast("Label revoked.");
      onClose();
    } catch {
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }
  async function printOne(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current) return;
    const count = Number(copies);
    setDownloadError(undefined);
    await sheet.print(async (signal) => {
      const source = await imageData(
        await stickerImage(review, active, size, signal, "light"),
      );
      const [width, height] = labelSize(active, size);
      return Array.from({ length: count }, (_, index) => ({
        key: `${label.code}-${index}`,
        code: label.code,
        source,
        width,
        height,
      }));
    });
  }
  async function downloadOne() {
    const signal = live.current?.signal;
    if (!signal || !current || sending.current) return;
    sending.current = true;
    setDownloading(true);
    setDownloadError(undefined);
    try {
      const blob = await stickerImage(review, active, size, signal);
      if (!signal.aborted) download(blob, `sharpen-${label.code}.svg`);
    } catch (failure) {
      setDownloadError(
        failure instanceof Error
          ? failure
          : new Error("Unable to download the label."),
      );
    } finally {
      sending.current = false;
      setDownloading(false);
    }
  }
  const title = `Label ${label.code}`;
  if (pending || error)
    return (
      <Modal title={title} onClose={onClose} busy={busy}>
        {pending ? (
          <Pending />
        ) : (
          error && <Failure error={error} retry={() => void reload()} />
        )}
      </Modal>
    );
  if (denied)
    return (
      <Modal title={title} onClose={onClose}>
        <Failure error={denied} retry={() => void reload(true)} />
      </Modal>
    );
  if (stale || rejected)
    return (
      <Modal
        title="Label changed"
        onClose={onClose}
        footer={
          <Button variant="primary" onClick={() => void reload(true)}>
            Refresh label
          </Button>
        }
      >
        <code className="label-code">{label.code}</code>
      </Modal>
    );
  if (revoke)
    return (
      <ConfirmDialog
        title="Revoke label code?"
        tone="danger"
        confirm="Revoke code"
        busy={busy}
        error={write.error}
        onClose={() => {
          write.reset();
          setRevoke(false);
        }}
        onConfirm={() => void revokeCode()}
      >
        {profile && <Identity profile={profile} />}
        <code className="label-code">{label.code}</code>
        <p>Printed labels with this code will stop working.</p>
      </ConfirmDialog>
    );
  return (
    <Modal
      title={title}
      onClose={onClose}
      busy={busy}
      className="label-editor"
      titleContent={
        <div className="label-actions">
          <h2>
            <code className="label-code">
              {label.code.slice(0, 6)}
              <wbr />
              {label.code.slice(6)}
            </code>
          </h2>
          <RowMenu label="Label actions" disabled={busy}>
            <RowMenuItem
              destructive
              onClick={() => {
                write.reset();
                setRevoke(true);
              }}
            >
              Revoke code
            </RowMenuItem>
          </RowMenu>
        </div>
      }
      wide
      footer={
        dirty ? (
          <Button
            type="submit"
            form={form}
            variant="primary"
            disabled={busy || !name.trim()}
          >
            {grind ? "Save label" : "Save"}
          </Button>
        ) : (
          <>
            <Button disabled={!current} onClick={() => void downloadOne()}>
              <Download size={16} aria-hidden /> Download SVG
            </Button>
            <Button
              data-tour="grind-print"
              variant="primary"
              disabled={!current}
              type="submit"
              form={outputForm}
            >
              <Printer size={16} aria-hidden /> Print label
            </Button>
          </>
        )
      }
    >
      <div className="label-design" data-dirty={dirty || undefined}>
        <fieldset className="label-assignment" disabled={busy}>
          {player ? (
            <div className="record">
              <Identity profile={player} />
              <Button variant="quiet" onClick={() => setPlayer(undefined)}>
                Clear
              </Button>
            </div>
          ) : (
            <PlayerPicker guild={guildId} title="Player" onPick={setPlayer} />
          )}
          <Form id={form} onSubmit={(e) => void save(e)}>
            <Field label={grind ? "Label name" : "Name"}>
              <input
                name="label"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={40}
                required
              />
            </Field>
          </Form>
          {write.error && <Notice tone="error">{write.error.message}</Notice>}
        </fieldset>
        {!dirty && (
          <>
            <div className="label-preview" aria-busy={preview.isFetching}>
              {image ? (
                <img src={image} alt="Skate label preview" />
              ) : preview.error ? (
                <Failure
                  error={preview.error}
                  retry={() => void preview.refetch()}
                />
              ) : (
                <Pending />
              )}
            </div>
            <Form id={outputForm} onSubmit={(event) => void printOne(event)}>
              <fieldset
                className="label-options"
                data-tour="grind-design"
                disabled={busy}
              >
                <Field label="Design">
                  <select
                    value={active}
                    onChange={(e) => setVariant(e.target.value as LabelVariant)}
                  >
                    <option value="compact">QR</option>
                    <option value="player" disabled={!profile?.registered_at}>
                      Player
                    </option>
                    <option
                      value="team"
                      disabled={
                        !profile?.registered_at || !profile?.team?.logo_emoji_id
                      }
                    >
                      Team logo
                    </option>
                  </select>
                </Field>
                <Field label="Height">
                  <select
                    value={size}
                    onChange={(e) =>
                      setSize(Number(e.target.value) as LabelHeight)
                    }
                  >
                    <option value="1">1″</option>
                    <option value="1.25">1¼″</option>
                    <option value="1.5">1½″</option>
                  </select>
                </Field>
                <Field label="Copies">
                  <input
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="20"
                    data-invalid="Choose 1 to 20."
                    required
                    value={copies}
                    onChange={(e) => setCopies(e.target.value)}
                  />
                </Field>
              </fieldset>
            </Form>
            {(downloadError || sheet.error) && (
              <Notice tone="error">
                {(downloadError ?? sheet.error)?.message}
              </Notice>
            )}
          </>
        )}
      </div>
      {sheet.sheet}
    </Modal>
  );
}
