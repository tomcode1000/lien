import { ConnectButton } from "@rainbow-me/rainbowkit";
import { classifyEvmWindowRejection } from "@qorechain/evm";
import {
  ArrowLeft,
  ArrowUpRight,
  BadgeCheck,
  CircleCheck,
  CircleX,
  Copy,
  FileSignature,
  Fingerprint,
  Landmark,
  LayoutDashboard,
  Search,
  ShieldAlert,
  UserCheck,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { formatEther, isAddress, parseEventLogs, type Address, type Hex } from "viem";
import { useAccount, useWriteContract } from "wagmi";

import { lienAbi } from "./data/lienAbi.js";
import {
  LIEN,
  RUN,
  addrUrl,
  client,
  confirmText,
  decodePacket,
  encodePacket,
  financing,
  invoiceId,
  pledgeText,
  pqcKey,
  qor,
  qorexNative,
  short,
  signWithQoreX,
  supplierState,
  toInvoice,
  txUrl,
  type FinancingView,
  type Packet,
} from "./lien.js";

const DEPLOY_BLOCK = 11149311n;
const I = { size: 16, strokeWidth: 1.75 } as const;
const errText = (e: any) => e?.shortMessage ?? e?.message ?? String(e);
const in30Days = () => new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10);
const toUnix = (d: string) => BigInt(Math.floor(new Date(`${d}T00:00:00Z`).getTime() / 1000));
const windowHint = (e: any) => {
  const r = classifyEvmWindowRejection(e);
  return r ? `The chain refused it because this account has no open EVM window (${r}). Approve a window for the registry in QoreX, then try again.` : errText(e);
};

// ---------------------------------------------------------------------------------------
// Routing: #/app, #/app/pledge, #/app/confirm?p=…, #/app/fund?p=…, #/app/check

export type Route = { page: "dashboard" | "pledge" | "confirm" | "fund" | "check"; packet?: string; inv?: string };
export function parseRoute(hash: string): Route {
  const [path, query] = hash.replace(/^#/, "").split("?");
  const page = (path.split("/")[2] || "dashboard") as Route["page"];
  const q = new URLSearchParams(query ?? "");
  const p = q.get("p") ?? undefined;
  const inv = q.get("inv") ?? undefined;
  return { page: ["dashboard", "pledge", "confirm", "fund", "check"].includes(page) ? page : "dashboard", packet: p, inv };
}
const linkTo = (page: Route["page"], packet?: string) => `#/app/${page}${packet ? `?p=${encodeURIComponent(packet)}` : ""}`;
const absolute = (hash: string) => `${location.origin}${location.pathname}${hash}`;

function CopyLink({ href, label }: { href: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="share">
      <div className="share-label">{label}</div>
      <div className="share-row">
        <input readOnly value={href} onFocus={(e) => e.target.select()} aria-label={label} />
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(href);
            setDone(true);
            setTimeout(() => setDone(false), 1800);
          }}
        >
          <Copy size={14} strokeWidth={2} /> {done ? "Copied" : "Copy link"}
        </button>
      </div>
    </div>
  );
}

function InvoiceCard({ p }: { p: Packet }) {
  const inv = toInvoice(p.invoice);
  return (
    <div className="inv-card">
      <div className="inv-head">
        <div>
          <div className="inv-no">Invoice {p.invoice.number}</div>
          <div className="inv-sub">Due {new Date(Number(inv.dueDate) * 1000).toUTCString().slice(0, 16)}</div>
        </div>
        <div className="inv-amt">{formatEther(inv.amount)} QOR</div>
      </div>
      <dl className="inv-grid">
        <dt>Supplier</dt>
        <dd><a href={addrUrl(p.supplier)}>{short(p.supplier, 4)}</a></dd>
        <dt>Customer</dt>
        <dd><a href={addrUrl(inv.debtor)}>{short(inv.debtor, 4)}</a></dd>
        <dt>Lender</dt>
        <dd><a href={addrUrl(p.lender)}>{short(p.lender, 4)}</a></dd>
        <dt>Advance</dt>
        <dd>{formatEther(BigInt(p.advance))} QOR</dd>
      </dl>
      <div className="inv-sigs">
        <span className={p.pledgeSig ? "sig on" : "sig"}>{p.pledgeSig ? <CircleCheck {...I} /> : <CircleX {...I} />} Supplier's pledge</span>
        <span className={p.confirmSig ? "sig on" : "sig"}>{p.confirmSig ? <CircleCheck {...I} /> : <CircleX {...I} />} Customer's confirmation</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Dashboard: live registry activity and the connected account

type Activity = { kind: string; tx: Hex; block: bigint; text: string; tone: "ok" | "bad" | "plain" };

function useActivity() {
  const [items, setItems] = useState<Activity[] | null>(null);
  const [stats, setStats] = useState({ financed: 0, advanced: 0n, caught: 0, suppliers: 0 });
  const [error, setError] = useState("");
  useEffect(() => {
    (async () => {
      try {
        // The testnet RPC answers at most 10,000 blocks per query, so read in chunks.
        const latest = await client.getBlockNumber();
        const ranges: [bigint, bigint][] = [];
        for (let from = DEPLOY_BLOCK; from <= latest; from += 9_999n) ranges.push([from, from + 9_998n > latest ? latest : from + 9_998n]);
        const logs = (await Promise.all(ranges.map(([fromBlock, toBlock]) => client.getLogs({ address: LIEN, fromBlock, toBlock })))).flat();
        const evs = parseEventLogs({ abi: lienAbi as any, logs }) as any[];
        const acts: Activity[] = [];
        let financed = 0, caught = 0, suppliers = 0;
        let advanced = 0n;
        for (const e of evs) {
          const a = e.args;
          if (e.eventName === "Financed") {
            financed++;
            advanced += a.advance;
            acts.push({ kind: "Financed", tx: e.transactionHash, block: e.blockNumber, text: `${short(a.lender, 4)} advanced ${formatEther(a.advance)} QOR to ${short(a.supplier, 4)}`, tone: "ok" });
          } else if (e.eventName === "DoublePledgeProven") {
            caught++;
            acts.push({ kind: "Double pledge caught", tx: e.transactionHash, block: e.blockNumber, text: `${short(a.supplier, 4)} lost a ${formatEther(a.deposit)} QOR deposit to ${short(a.firstLender, 4)} and ${short(a.secondLender, 4)}`, tone: "bad" });
          } else if (e.eventName === "DepositPosted") {
            suppliers++;
            acts.push({ kind: "Deposit posted", tx: e.transactionHash, block: e.blockNumber, text: `${short(a.supplier, 4)} posted ${formatEther(a.deposit)} QOR and pinned an ML-DSA-87 key`, tone: "plain" });
          } else if (e.eventName === "Released") {
            acts.push({ kind: "Advance released", tx: e.transactionHash, block: e.blockNumber, text: `${formatEther(a.advance)} QOR released to ${short(a.supplier, 4)}`, tone: "plain" });
          } else if (e.eventName === "Reclaimed") {
            acts.push({ kind: "Advance reclaimed", tx: e.transactionHash, block: e.blockNumber, text: `${short(a.lender, 4)} took back ${formatEther(a.advance)} QOR`, tone: "plain" });
          }
        }
        setItems(acts.reverse());
        setStats({ financed, advanced, caught, suppliers });
      } catch (e) {
        setError(errText(e));
        setItems([]);
      }
    })();
  }, []);
  return { items, stats, error };
}

function AccountPanel() {
  const { address } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const [st, setSt] = useState<{ deposit: bigint; held: bigint; earnings: bigint; credit: bigint; exists: boolean; closed: boolean; cheat: boolean } | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (!address) return setSt(null);
    (async () => {
      const s = await supplierState(address);
      const read = (fn: string) => client.readContract({ address: LIEN, abi: lienAbi, functionName: fn as any, args: [address] }) as Promise<bigint>;
      const [held, earnings, credit] = await Promise.all([read("held"), read("earnings"), read("credit")]);
      setSt({ deposit: s.deposit, held, earnings, credit, exists: s.exists, closed: s.closed, cheat: s.provenDoublePledger });
    })().catch(() => setSt(null));
  }, [address, msg]);
  if (!address)
    return (
      <div className="panel-card">
        <div className="panel-title"><Wallet {...I} /> Your account</div>
        <p className="muted small">Connect QoreX (on Testnet) to see your deposit, held advances and anything you can withdraw.</p>
        <ConnectButton chainStatus="none" showBalance={false} />
      </div>
    );
  const withdraw = async () => {
    try {
      setMsg("Approve in QoreX.");
      const h = await writeContractAsync({ address: LIEN, abi: lienAbi, functionName: "withdraw" });
      setMsg(`Withdrawn: ${h}`);
    } catch (e) {
      setMsg(windowHint(e));
    }
  };
  return (
    <div className="panel-card">
      <div className="panel-title"><Wallet {...I} /> Your account <a className="addr" href={addrUrl(address)}>{short(address, 4)}</a></div>
      {st ? (
        <div className="kv">
          <span>Deposit</span><b>{st.exists ? `${formatEther(st.deposit)} QOR${st.closed ? " · closed" : ""}` : "none"}</b>
          <span>Advances held for you</span><b>{formatEther(st.held)} QOR</b>
          <span>Earnings released</span><b>{formatEther(st.earnings)} QOR</b>
          <span>Refunds and shares you can withdraw</span><b>{formatEther(st.credit)} QOR</b>
        </div>
      ) : (
        <p className="muted small">Reading the registry…</p>
      )}
      {st?.cheat && <p className="error small">This account was caught pledging an invoice twice.</p>}
      <div className="row-gap">
        <a className="btn" href={linkTo("pledge")}>
          <FileSignature size={15} strokeWidth={2} /> Pledge an invoice
        </a>
        <button disabled={!st || st.credit === 0n} onClick={withdraw}>
          Withdraw {st && st.credit > 0n ? `${formatEther(st.credit)} QOR` : ""}
        </button>
      </div>
      {msg && <p className="msg">{msg}</p>}
    </div>
  );
}

function Dashboard() {
  const { items, stats, error } = useActivity();
  return (
    <>
      <PageHead title="Registry" sub="Every financing on the Lien registry, read live from the QoreChain testnet." />
      <div className="kpis">
        <div className="kpi"><span className="kpi-n">{items ? stats.financed : "…"}</span><span className="kpi-l">Invoices financed</span></div>
        <div className="kpi"><span className="kpi-n">{items ? formatEther(stats.advanced) : "…"}</span><span className="kpi-l">QOR advanced</span></div>
        <div className="kpi"><span className="kpi-n bad">{items ? stats.caught : "…"}</span><span className="kpi-l">Double pledges caught</span></div>
        <div className="kpi"><span className="kpi-n">{items ? stats.suppliers : "…"}</span><span className="kpi-l">Supplier deposits</span></div>
      </div>
      <div className="two">
        <div className="panel-card">
          <div className="panel-title"><LayoutDashboard {...I} /> Activity</div>
          {error && <p className="error small">Could not read the registry: {error}</p>}
          {!items && <p className="muted small">Reading events from the chain…</p>}
          <ul className="feed">
            {items?.slice(0, 12).map((a) => (
              <li key={a.tx + a.kind}>
                <span className={`feed-dot ${a.tone}`} />
                <span className="feed-text">
                  <b>{a.kind}</b>
                  <span>{a.text}</span>
                </span>
                <a className="tx" href={txUrl(a.tx)} target="_blank" rel="noreferrer" aria-label="Open transaction">
                  <ArrowUpRight size={14} strokeWidth={1.75} />
                </a>
              </li>
            ))}
          </ul>
        </div>
        <AccountPanel />
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Pledge (supplier) -> link for the customer

function Pledge() {
  const { address } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const [st, setSt] = useState<Awaited<ReturnType<typeof supplierState>> | null>(null);
  const [deposit, setDeposit] = useState("2");
  const [f, setF] = useState({ debtor: "", number: "INV-6001", amount: "2", due: in30Days(), lender: "", advance: "1" });
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [msg, setMsg] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.trim() });
  useEffect(() => {
    if (address) supplierState(address).then(setSt).catch(() => setSt(null));
  }, [address, msg]);
  const valid = isAddress(f.debtor) && isAddress(f.lender) && Number(f.advance) > 0 && Number(f.advance) <= Number(f.amount);

  const post = async () => {
    try {
      setMsg("Approve the deposit in QoreX.");
      const h = await writeContractAsync({ address: LIEN, abi: lienAbi, functionName: "postDeposit", value: qor(deposit) });
      setMsg(`Deposit posted: ${h}`);
    } catch (e) {
      setMsg(windowHint(e));
    }
  };
  const sign = async () => {
    try {
      if (!address) throw new Error("Connect QoreX first.");
      const inv = { debtor: f.debtor as Address, number: f.number, amount: qor(f.amount), dueDate: toUnix(f.due) };
      const t = await pledgeText(address, inv, f.lender as Address, qor(f.advance));
      setText(t);
      setMsg("QoreX shows you exactly this text. Sign it with your post-quantum key.");
      const { sig } = await signWithQoreX(t);
      const p: Packet = {
        v: 1, registry: LIEN, supplier: address,
        invoice: { debtor: inv.debtor, number: f.number, amount: inv.amount.toString(), dueDate: inv.dueDate.toString() },
        lender: f.lender as Address, advance: qor(f.advance).toString(), pledgeSig: sig,
      };
      setLink(absolute(linkTo("confirm", encodePacket(p))));
      setMsg("");
    } catch (e) {
      setMsg(errText(e));
    }
  };

  return (
    <>
      <PageHead title="Pledge an invoice" sub="Borrow against an invoice your customer will pay later. You pledge it to one lender; pledging it twice costs your deposit." />
      <div className="two">
        <div className="panel-card">
          <div className="panel-title"><FileSignature {...I} /> Invoice and lender</div>
          <div className="fields">
            <label>Customer (owes the invoice)<input value={f.debtor} onChange={set("debtor")} placeholder="0x…" spellCheck={false} /></label>
            <label>Invoice number<input value={f.number} onChange={set("number")} /></label>
            <label>Amount (QOR)<input value={f.amount} onChange={set("amount")} inputMode="decimal" /></label>
            <label>Due date<input type="date" value={f.due} onChange={set("due")} /></label>
            <label>Lender<input value={f.lender} onChange={set("lender")} placeholder="0x…" spellCheck={false} /></label>
            <label>Advance you want (QOR)<input value={f.advance} onChange={set("advance")} inputMode="decimal" /></label>
          </div>
          <button className="primary" disabled={!address || !valid || !st?.exists} onClick={sign}>
            <FileSignature size={15} strokeWidth={2} /> Sign pledge in QoreX
          </button>
          {!address && <p className="muted small">Connect QoreX to sign.</p>}
          {address && st && !st.exists && <p className="muted small">Post a deposit first (right).</p>}
          {text && <pre className="signed">{text}</pre>}
          {link && <CopyLink href={link} label="Send this link to your customer to confirm the invoice" />}
          {msg && <p className="msg">{msg}</p>}
        </div>
        <div className="panel-card">
          <div className="panel-title"><Wallet {...I} /> Your deposit</div>
          <p className="muted small">
            Lenders fund suppliers who have a deposit at stake. It pays the lenders if you ever pledge one invoice twice, and you
            can withdraw it when you close your account.
          </p>
          <div className="kv">
            <span>Current deposit</span>
            <b>{st ? (st.exists ? `${formatEther(st.deposit)} QOR` : "none") : address ? "…" : "connect QoreX"}</b>
          </div>
          {!st?.exists && (
            <div className="row-gap">
              <input className="narrow" value={deposit} onChange={(e) => setDeposit(e.target.value)} aria-label="Deposit in QOR" />
              <button onClick={post} disabled={!address}>Post deposit</button>
            </div>
          )}
          <ConnectButton chainStatus="none" showBalance={false} />
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Confirm (customer) -> link for the lender

function Confirm({ packet }: { packet?: string }) {
  const p = useMemo(() => { try { return packet ? decodePacket(packet) : null; } catch { return null; } }, [packet]);
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (p) confirmText(p.supplier, toInvoice(p.invoice)).then(setText).catch((e) => setMsg(errText(e)));
  }, [p]);
  if (!p) return <Missing what="your supplier's link" />;
  const confirm = async () => {
    try {
      const { sig } = await signWithQoreX(text);
      setLink(absolute(linkTo("fund", encodePacket({ ...p, confirmSig: sig }))));
      setMsg("");
    } catch (e) {
      setMsg(errText(e));
    }
  };
  return (
    <>
      <PageHead title="Confirm an invoice" sub="Your supplier wants to borrow against an invoice you owe. Confirm it only if it is real: the lender pays only with your signature." />
      <div className="two">
        <InvoiceCard p={p} />
        <div className="panel-card">
          <div className="panel-title"><UserCheck {...I} /> What you sign</div>
          <pre className="signed">{text || "Loading…"}</pre>
          <button className="primary" disabled={!text} onClick={confirm}>
            <BadgeCheck size={15} strokeWidth={2} /> I owe this. Sign in QoreX
          </button>
          {link && <CopyLink href={link} label="Send this link to the lender" />}
          {msg && <p className="msg">{msg}</p>}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Fund (lender)

function Fund({ packet }: { packet?: string }) {
  const { address } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const p = useMemo(() => { try { return packet ? decodePacket(packet) : null; } catch { return null; } }, [packet]);
  const [checks, setChecks] = useState<{ label: string; ok: boolean }[] | null>(null);
  const [msg, setMsg] = useState("");
  const [tx, setTx] = useState<Hex | null>(null);
  useEffect(() => {
    if (!p) return;
    (async () => {
      const inv = toInvoice(p.invoice);
      const [s, cust, prior] = await Promise.all([supplierState(p.supplier), pqcKey(inv.debtor), invoiceId(inv).then(financing)]);
      setChecks([
        { label: `Supplier has a ${formatEther(s.deposit)} QOR deposit at stake`, ok: s.exists && !s.closed },
        { label: "Supplier signed the pledge with ML-DSA-87", ok: !!p.pledgeSig },
        { label: "Customer has a registered post-quantum key", ok: cust.registered && cust.proven },
        { label: "Customer confirmed the invoice with ML-DSA-87", ok: !!p.confirmSig },
        { label: prior ? `Already financed by ${short(prior.lender, 4)}. Funding it would bounce your money back.` : "No one financed this invoice before", ok: !prior },
        { label: address ? "The pledge names you as the lender" : "Connect the lender's QoreX account", ok: !!address && address.toLowerCase() === p.lender.toLowerCase() },
      ]);
    })().catch((e) => setMsg(errText(e)));
  }, [p, address]);
  if (!p) return <Missing what="the link from the customer" />;
  const allOk = !!checks && checks.every((c) => c.ok);
  const fund = async () => {
    try {
      const key = await pqcKey(p.supplier);
      setMsg("The chain checks both signatures again with pqcVerify. Approve in QoreX.");
      const h = await writeContractAsync({
        address: LIEN, abi: lienAbi, functionName: "fund",
        args: [p.supplier, toInvoice(p.invoice), { lender: p.lender, advance: BigInt(p.advance), signature: p.pledgeSig! }, p.confirmSig!, key.pubkey],
        value: BigInt(p.advance),
      });
      setTx(h);
      setMsg("");
    } catch (e) {
      setMsg(windowHint(e));
    }
  };
  return (
    <>
      <PageHead title="Fund an invoice" sub="All three checks run again on chain in the same transaction. Fund only when every line is green." />
      <div className="two">
        <InvoiceCard p={p} />
        <div className="panel-card">
          <div className="panel-title"><Landmark {...I} /> Checks</div>
          {!checks && <p className="muted small">Checking the chain…</p>}
          <ul className="checklist">
            {checks?.map((c, i) => (
              <li key={i}>{c.ok ? <CircleCheck {...I} className="ok" /> : <CircleX {...I} className="no" />} {c.label}</li>
            ))}
          </ul>
          <button className="primary" disabled={!allOk} onClick={fund}>
            <Landmark size={15} strokeWidth={2} /> Fund {formatEther(BigInt(p.advance))} QOR
          </button>
          {!address && <ConnectButton chainStatus="none" showBalance={false} />}
          {tx && (
            <p className="msg">
              Funded. <a href={txUrl(tx)} target="_blank" rel="noreferrer">View the transaction</a>. The advance is held for the hold
              period, then released to the supplier.
            </p>
          )}
          {msg && <p className="msg">{msg}</p>}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Check (anyone)

function Check({ inv }: { inv?: string }) {
  const run = RUN as any;
  const [f, setF] = useState({ debtor: run.accounts.customer.evm as string, number: "INV-5001", amount: "2", due: in30Days() });
  const [res, setRes] = useState<{ f: FinancingView | null; cheat?: boolean; id: Hex } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.trim() });
  // #/app/check?inv=INV-4472 opens with an invoice from the testnet run already checked
  useEffect(() => {
    const id = inv && run.invoices[inv];
    if (id) go(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inv]);
  const go = async (id?: Hex) => {
    setBusy(true); setMsg(""); setRes(null);
    try {
      if (!id && !isAddress(f.debtor)) throw new Error("Enter the customer as a 0x address.");
      const fp = id ?? (await invoiceId({ debtor: f.debtor as Address, number: f.number, amount: qor(f.amount), dueDate: toUnix(f.due) }));
      const fin = await financing(fp);
      setRes({ f: fin, id: fp, cheat: fin ? (await supplierState(fin.supplier)).provenDoublePledger : undefined });
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHead title="Check an invoice" sub="No wallet needed. Enter the invoice you are shown; Lien looks up its fingerprint." />
      <div className="panel-card">
        <div className="fields four">
          <label>Customer<input value={f.debtor} onChange={set("debtor")} spellCheck={false} /></label>
          <label>Invoice number<input value={f.number} onChange={set("number")} /></label>
          <label>Amount (QOR)<input value={f.amount} onChange={set("amount")} /></label>
          <label>Due date<input type="date" value={f.due} onChange={set("due")} /></label>
        </div>
        <div className="row-gap">
          <button className="primary" disabled={busy} onClick={() => go()}><Search size={15} strokeWidth={2} /> {busy ? "Checking…" : "Check invoice"}</button>
          <span className="muted small">or try</span>
          <button disabled={busy} onClick={() => go(run.invoices["INV-4471"])}>INV-4471</button>
          <button disabled={busy} onClick={() => go(run.invoices["INV-4472"])}>INV-4472</button>
        </div>
        {msg && <p className="error small">{msg}</p>}
        {res && (
          <div className={`answer ${!res.f ? "good" : res.cheat ? "bad" : "warn"}`}>
            {!res.f ? <CircleCheck {...I} /> : res.cheat ? <ShieldAlert {...I} /> : <Fingerprint {...I} />}
            <div>
              <b>{!res.f ? "Never financed" : res.cheat ? "Pledged twice. Do not fund." : "Already financed"}</b>
              <span>
                {!res.f
                  ? "You can fund it once the supplier's pledge and the customer's confirmation check out."
                  : `Lender ${short(res.f.lender, 4)} advanced ${formatEther(res.f.advance)} QOR to ${short(res.f.supplier, 4)} on ${new Date(Number(res.f.fundedAt) * 1000).toUTCString().replace(" GMT", " UTC")}.`}
              </span>
              <code>{res.id}</code>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------
function PageHead({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="page-head">
      <h1>{title}</h1>
      <p>{sub}</p>
    </div>
  );
}

function Missing({ what }: { what: string }) {
  return (
    <div className="panel-card empty">
      <div className="panel-title">Nothing to show yet</div>
      <p className="muted">Open this page from {what}. Links from Lien carry the invoice and its signatures, so nothing is stored on a server.</p>
      <a className="btn" href={linkTo("dashboard")}>Go to the registry</a>
    </div>
  );
}

export function LienApp({ route }: { route: Route }) {
  const hasQoreX = typeof window !== "undefined" && !!qorexNative();
  const nav: { page: Route["page"]; label: string; icon: ReactNode; hint?: string }[] = [
    { page: "dashboard", label: "Registry", icon: <LayoutDashboard size={16} strokeWidth={1.75} /> },
    { page: "check", label: "Check an invoice", icon: <Search size={16} strokeWidth={1.75} /> },
    { page: "pledge", label: "Pledge", icon: <FileSignature size={16} strokeWidth={1.75} />, hint: "Supplier" },
    { page: "confirm", label: "Confirm", icon: <UserCheck size={16} strokeWidth={1.75} />, hint: "Customer" },
    { page: "fund", label: "Fund", icon: <Landmark size={16} strokeWidth={1.75} />, hint: "Lender" },
  ];
  return (
    <div className="app">
      <aside className="side">
        <a className="brand" href="#">
          <span className="brand-mark" aria-hidden="true" /> Lien
        </a>
        <nav className="side-nav">
          {nav.map((n) => (
            <a key={n.page} href={linkTo(n.page)} className={route.page === n.page ? "side-link on" : "side-link"}>
              {n.icon}
              <span>{n.label}</span>
              {n.hint && <em>{n.hint}</em>}
            </a>
          ))}
        </nav>
        <div className="side-foot">
          <span className="net"><span className="dot" /> qorechain-diana</span>
          <a href={addrUrl(LIEN)} className="muted small">Registry {short(LIEN, 4)}</a>
          <a href="#" className="muted small side-back"><ArrowLeft size={13} strokeWidth={2} /> lien home</a>
        </div>
      </aside>
      <main className="main">
        <div className="topbar">
          {!hasQoreX && (
            <span className="topnote">
              Signing needs <a href="https://qorechain.io/qorex">QoreX</a> on Testnet. Reading works without it.
            </span>
          )}
          <span className="grow" />
          <ConnectButton chainStatus="icon" showBalance={false} />
        </div>
        <div className="content">
          {route.page === "dashboard" && <Dashboard />}
          {route.page === "check" && <Check inv={route.inv} />}
          {route.page === "pledge" && <Pledge />}
          {route.page === "confirm" && <Confirm packet={route.packet} />}
          {route.page === "fund" && <Fund packet={route.packet} />}
        </div>
      </main>
    </div>
  );
}
