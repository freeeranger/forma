/** Settings › Devices, on a personal server: what's connected, and a code (as a QR code) to connect another. */
import { useCallback, useEffect, useRef, useState } from "react";
import { CircleAlert, Plus } from "@/ui/icons";
import { Button } from "@/ui/button";
import { api } from "../lib/api";
import { app } from "../lib/app";
import { useEditor } from "../state/store";
import { relativeDate } from "../panels/chat/elements/history";
import { confirmDialog } from "./ask";
import { FormError } from "./Dialog";
import { CopyField, Dot, Row, Section } from "./settingsLayout";

type Device = { id: string; name: string; createdAt: number; lastSeen: number; current: boolean };
type PairCode = { code: string; url: string; qr: string; minutes: number };

const fetchDevices = () => api<{ devices: Device[] }>("/api/devices", { global: true }).then((r) => r.devices);

/** An address that means "this computer", wherever it's opened. */
const onlyHere = (url: string) => ["localhost", "127.0.0.1"].includes(new URL(url).hostname);

const useTailscale = () => useEditor((s) => s.hosted?.personal?.tailscale);

export function DevicesPage() {
  const tailscale = useTailscale();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState("");
  useEffect(() => {
    fetchDevices().then(setDevices, (e: Error) => setError(e.message));
  }, []);

  const remove = async (d: Device) => {
    const ok = await confirmDialog({
      title: `Remove “${d.name}”?`,
      message: tailscale?.open
        ? "It's disconnected right away. A lost device should leave your Tailscale network too, or it can connect again."
        : "It's disconnected right away and needs a new code to come back.",
      confirm: "Remove",
      danger: true,
    });
    if (!ok) return;
    setError("");
    try {
      await api(`/api/devices/${d.id}`, { method: "DELETE", global: true });
      setDevices((all) => all?.filter((x) => x.id !== d.id) ?? all);
    } catch (e) {
      setError(`Couldn't remove “${d.name}”: ${(e as Error).message}`);
    }
  };

  return (
    <>
      {error && <FormError>{error}</FormError>}
      <span className="sr-only" role="status">
        {added && `${added} connected`}
      </span>
      <Section
        title="Connected"
        action={
          <Button
            variant="ghost"
            size="sm"
            className="pointer-coarse:h-9"
            aria-expanded={adding}
            onClick={() => {
              setAdded("");
              setAdding(!adding);
            }}
          >
            <Plus aria-hidden /> Add device
          </Button>
        }
      >
        {adding && devices && (
          <AddDevice
            known={devices}
            onConnected={(all, device) => {
              setDevices(all);
              setAdding(false);
              setAdded(device.name);
            }}
          />
        )}
        {devices?.map((d) => (
          <Row
            key={d.id}
            title={<span className="truncate">{d.name}</span>}
            description={
              d.current ? (
                <span className="flex items-center gap-1.5 text-foreground/80">
                  <Dot tone="ok" /> This device
                </span>
              ) : (
                <time dateTime={new Date(d.lastSeen).toISOString()} title={new Date(d.lastSeen).toLocaleString()}>
                  Last used {relativeDate(d.lastSeen)}
                </time>
              )
            }
            action
          >
            {d.current ? (
              <form method="post" action="/logout" className="m-0" onSubmit={() => app?.signedOut()}>
                <Button type="submit" variant="secondary" size="sm" className="pointer-coarse:h-9">
                  Sign out
                </Button>
              </form>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                className="pointer-coarse:h-9"
                aria-label={`Remove ${d.name}`}
                onClick={() => void remove(d)}
              >
                Remove
              </Button>
            )}
          </Row>
        ))}
      </Section>
    </>
  );
}

/** The code, until it has let a device in or run out. */
function AddDevice({ known, onConnected }: { known: Device[]; onConnected: (all: Device[], added: Device) => void }) {
  const tailscale = useTailscale();
  const [pair, setPair] = useState<PairCode | null>(null);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState("");
  const before = useRef(new Set(known.map((d) => d.id)));
  const connected = useRef(onConnected);
  connected.current = onConnected;

  const newCode = useCallback(async () => {
    setError("");
    try {
      setPair(await api<PairCode>("/api/devices/code", { global: true, body: {} }));
      setExpired(false);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void newCode(), [newCode]);

  // Watch for the device it lets in.
  useEffect(() => {
    if (!pair) return;
    const check = setInterval(() => {
      fetchDevices().then(
        (all) => {
          const device = all.find((d) => !before.current.has(d.id));
          if (device) connected.current(all, device);
        },
        () => {},
      );
    }, 2000);
    const end = setTimeout(() => {
      clearInterval(check);
      setExpired(true);
    }, pair.minutes * 60_000);
    return () => {
      clearInterval(check);
      clearTimeout(end);
    };
  }, [pair]);

  if (expired || error)
    return (
      <Row title={error ? "Couldn't make a code" : "The code ran out"} description={error || undefined} action>
        <Button variant="secondary" size="sm" className="pointer-coarse:h-9" onClick={() => void newCode()}>
          New code
        </Button>
      </Row>
    );
  return (
    <div className="settings-add-device flex items-center gap-6 py-5 max-sm:flex-col max-sm:items-stretch">
      {/* Scanners want dark on light with a margin, in either theme: the SVG brings both. */}
      {pair ? (
        <img
          className="size-40 flex-none rounded-lg max-sm:size-52 max-sm:self-center"
          src={`data:image/svg+xml,${encodeURIComponent(pair.qr)}`}
          alt="QR code of the link"
        />
      ) : (
        <div className="size-40 flex-none rounded-lg bg-muted max-sm:size-52 max-sm:self-center" aria-hidden />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <p className="m-0 text-sm">
          {tailscale ? (
            <>
              Open the Forma app on your phone and type <strong className="font-semibold">{tailscale.name}</strong>, or scan this. On a
              computer, open the link.
            </>
          ) : (
            "Scan this with your phone, or open the link on another device."
          )}
        </p>
        <CopyField code={pair?.url ?? " "} lang="text" label="the link" />
        <p className="m-0 text-xs text-muted-foreground">
          {pair && (
            <>
              Code <span className="font-mono text-foreground select-all">{pair.code}</span>. It works once, for {pair.minutes} minutes.
            </>
          )}
        </p>
        {pair && onlyHere(pair.url) && (
          <p className="m-0 flex gap-1.5 text-xs">
            <CircleAlert className="mt-px size-3.5 flex-none text-destructive-text" aria-hidden />
            <span>
              Only the server's own computer can open this. Start it with <code className="whitespace-nowrap">--tailscale</code> to connect
              other devices.
            </span>
          </p>
        )}
      </div>
    </div>
  );
}
