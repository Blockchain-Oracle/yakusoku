"use client"

import {useRef, useState} from "react"
import {ArrowLeft,ArrowRight,ArrowUpRight,Compass} from "lucide-react"
import {sections,placePath} from "@/lib/product-nav"
import type {Network} from "@/lib/networks"
import {Art,Cardano} from "./art"

const hero = [
  [
    'One treasury.',
    'Your rules',
    'Pay your team, lock a token allocation or put a grant to a vote. Cardano enforces the rules and anyone can check the receipt.',
    'Open treasury',
  ],
  [
    'A vote with',
    'a paper trail',
    'Read the proposal, follow the vote, and check what passed. See which payments followed.',
    'See proposals',
  ],
  [
    'One supply.',
    'Every share',
    'Set the supply, divide it among your community and team, and plan when each share unlocks.',
    'Open launchpad',
  ],
  [
    'Your money,',
    'in one place',
    'See what you can claim, when your next payment unlocks and which projects need your signature.',
    'Open wallet',
  ],
  [
    'Give back to',
    'your holders',
    'Plan an airdrop, set a campaign budget, or calculate how much revenue goes to your community.',
    'View rewards',
  ],
  [
    'Follow the',
    'money',
    'Inspect the public ledger and trace a payment from its approvals to the transaction on Cardano.',
    'View public proof',
  ],
]
export function Landing({network}: {network: Network}) {
  const [pick, select] = useState(0)
  const path = (key: string) => placePath(network,key)
  const [one, two, body, action] = hero[pick]
  const s = sections[pick]
  const stage = useRef<HTMLDivElement>(null)
  function preview(i: number) {
    select(i)
    if (window.matchMedia('(max-width:740px)').matches)
      window.scrollTo({
        top: 0,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })
  }
  const move = (n: number) => preview((pick + n + 6) % 6)
  return (
    <div className="front">
      <main className="landing frame">
        <div className="hero">
          <div className="heroText">
            <div className="eyebrow">
              <Cardano /> Built on Cardano
            </div>
            <div key={s.key} className="change" aria-live="polite">
              <h1>
                {one}
                <br />
                {two}
                <em>.</em>
              </h1>
              <p>{body}</p>
            </div>
            <div className="row ctas">
              <a className="btn orange" href={path(s.key)}>
                {action}
                <ArrowUpRight />
              </a>
              <a className="btn light" href={pick === 5 ? path('governance') : path('proof')}>
                <Compass />
                {pick === 5 ? 'See proposals' : 'Explore proof'}
              </a>
            </div>
          </div>
          <div
            className="stage"
            ref={stage}
            onPointerMove={(e) => {
              if (e.pointerType !== 'mouse') return
              const box = stage.current!.getBoundingClientRect()
              stage.current!.style.setProperty('--mx', ((e.clientX - box.left) / box.width - 0.5) * 22 + 'px')
              stage.current!.style.setProperty('--my', ((e.clientY - box.top) / box.height - 0.5) * 20 + 'px')
            }}
            onPointerLeave={() => {
              stage.current!.style.setProperty('--mx', '0px')
              stage.current!.style.setProperty('--my', '0px')
            }}
          >
            <svg className="orbit" viewBox="0 0 600 536" aria-hidden="true">
              <g fill="none" stroke="currentColor" strokeWidth=".8" transform="rotate(-26 300 268)">
                <ellipse cx="300" cy="268" rx="309" ry="197" strokeDasharray="3 5" />
                <ellipse cx="300" cy="268" rx="280" ry="235" strokeDasharray="1.5 5" />
              </g>
              {[
                [90, 130],
                [515, 380],
                [392, 23],
                [69, 430],
              ].map(([x, y]) => (
                <path key={x} d={'M' + (x - 5) + ' ' + y + 'h10m-5 -5v10'} stroke="currentColor" />
              ))}
            </svg>
            <div className="floor" />
            <a className="model" key={s.art} href={path(s.key)} aria-label={'Open ' + s.name}>
              <Art name={s.art} alt={s.name} />
            </a>
            <Art className="token silver" name="coin0" />
            <Art className="token graphite" name="coin2" />
            <Art className="token tangerine" name="coin1" />
            <div className="pager">
              <button aria-label="Previous product" onClick={() => move(-1)}>
                <ArrowLeft size={17} />
              </button>
              <span>
                0{pick + 1} <i>/</i> 06
              </span>
              <button aria-label="Next product" onClick={() => move(1)}>
                <ArrowRight size={17} />
              </button>
            </div>
          </div>
        </div>
        <div className="rail" aria-label="Product previews">
          {sections.map((entry, i) => (
            <button
              key={entry.key}
              aria-pressed={i === pick}
              onClick={() => {
                if (i === pick) window.location.assign(path(entry.key))
                else preview(i)
              }}
            >
              <Art name={entry.art} />
              <span>{entry.name}</span>
              {i === pick && <ArrowUpRight className="openPreview" size={15} />}
            </button>
          ))}
        </div>
        <section className="explain">
          <div className="eyebrow">
            <i /> Inside Yakusoku
          </div>
          <div className="row between wrap entryDoors">
            <a href={path("treasury")}>
              I run a project <ArrowRight size={18} />
            </a>
            <a href={path("wallet")}>
              I get paid <ArrowRight size={18} />
            </a>
            <a href={path("proof")}>
              I’m checking a project <ArrowRight size={18} />
            </a>
          </div>
          <h2>Where does the money go?</h2>
          <div className="explainGrid">
            <a href={path("governance")}>
              <span className="kicker">01 / Decisions</span>
              <h3>What’s up for a vote?</h3>
              <p>Read the proposal and see how much voting power backed the decision.</p>
              <footer>
                <b>Read proposals</b>
                <ArrowRight />
              </footer>
            </a>
            <a href={path("treasury")}>
              <span className="kicker">02 / Treasury</span>
              <h3>What’s in the account?</h3>
              <p>Check a project’s balances, spending limits and approved payments.</p>
              <footer>
                <b>Inspect the balance</b>
                <ArrowRight />
              </footer>
            </a>
            <a href={path("launch")}>
              <span className="kicker">03 / Distribution</span>
              <h3>Who gets a share?</h3>
              <p>
                Inspect a token’s supply and trace the release schedule for each allocation.
              </p>
              <footer>
                <b>Plan a launch</b>
                <ArrowRight />
              </footer>
            </a>
          </div>
        </section>
        <div className="flex flex-wrap items-center justify-center gap-4 px-5 pb-10 text-sm text-ink-2">
          <a href="/docs" className="underline underline-offset-4">Read the guides</a>
          <span>Built with Mesh and Demeter on Cardano</span>
        </div>
      </main>
    </div>
  )
}
