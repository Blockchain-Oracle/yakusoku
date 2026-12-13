"use client"

import {useRef, useState} from "react"
import {ArrowLeft,ArrowRight,ArrowUpRight,Compass,Play} from "lucide-react"
import {sections,placePath} from "@/lib/product-nav"
import type {Network} from "@/lib/networks"
import {headline,summary,examples,positioning} from "@/lib/intro"
import {Art,Cardano} from "./art"

const hero = [
  [...headline, summary, 'Start a project'],
  [
    'Put spending',
    'to a vote',
    'Propose a payment from a community treasury. Holders vote on the recipient and amount. Stewards can only pay what passed.',
    'See project votes',
  ],
  [
    'Launch your',
    'token',
    'Set the supply, schedule releases and lock your share of a Minswap pool. Holders can check the unlock date.',
    'Open launchpad',
  ],
  [
    'What’s due',
    'to you',
    'See your pay, rewards and upcoming releases across projects. Open a payslip or check a payment that needs your signature.',
    'Open wallet',
  ],
  [
    'Reward your',
    'community',
    'Fund a campaign for a list of wallets or start a membership season. Each person can look up their share and claim it.',
    'View rewards',
  ],
  [
    'Check a',
    'payment',
    'Look up a project or transaction. Match the recipient and amount to the public record on Cardano, even without a wallet.',
    'Open Explorer',
  ],
]

const stories = [
  {
    art: 'payroll',
    title: 'Payroll',
    team: ['Choose who can sign, set a spending limit and pay eligible team members together. Try an assistant’s allowance on Preprod.', 'Run payroll', '/docs/payroll'],
    member: ['Open a payslip in My pay. To check a transfer, match the wallet and amount on the receipt. The pay agreement stays private.', 'Check Kojo’s receipt', examples.invoice],
  },
  {
    art: 'launch',
    title: 'Token launch',
    team: ['Issue a fixed supply, schedule team allocations and lock the tokens that represent your share of the trading pool.', 'Plan a launch', '/docs/token'],
    member: ['Check when Lumen Works can withdraw its share of the pool. See the supply and trade SPRK through Minswap on Preprod.', 'Inspect Lumen’s lock', examples.lock],
  },
  {
    art: 'vote',
    title: 'Community spending',
    team: ['Put a grant to a vote, or fund a reward campaign and let eligible wallets collect their share.', 'Set up a vote', '/docs/governance'],
    member: ['See who would receive a grant and how much. Stake your project tokens to vote, then follow the count and the payment.', 'See Canopy’s votes', examples.vote],
  },
] as const

export function Landing({network, mainnetOpen}: {network: Network; mainnetOpen: boolean}) {
  const [pick, select] = useState(0)
  const [role, setRole] = useState<'team' | 'member'>('team')
  const path = (key: string) => placePath(network,key)
  const [one, two, body, action] = hero[pick]
  const s = sections[pick]
  const primary = pick === 0 ? '/' + network + '/new' : pick === 1 ? path(s.key) + '?view=projects' : path(s.key)
  const stage = useRef<HTMLDivElement>(null)
  function preview(i: number) {
    select(i)
    if (window.matchMedia('(max-width:740px)').matches)
      window.scrollTo({
        top: 0,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })
  }
  const move = (n: number) => preview((pick + n + sections.length) % sections.length)
  return (
    <div className="front">
      <main className="landing frame">
        <div className="hero">
          <div className="heroText">
            {mainnetOpen ? (
              <div className="networkIntro">
                <div className="networkIdentity">
                  <span className="kicker">Yakusoku</span>
                  <a
                    className="mainnetLive"
                    href={network === 'mainnet' ? '/mainnet/yakusoku' : '/mainnet'}
                    aria-describedby="mainnet-risk"
                  >
                    <span className="liveDot" aria-hidden="true" />
                    Live on Cardano mainnet
                    <span className="liveBeta">Beta</span>
                    <ArrowUpRight size={17} aria-hidden="true" />
                  </a>
                </div>
                {network !== 'mainnet' && (
                  <small id="mainnet-risk">Mainnet uses real ADA. Unaudited contracts. Use small amounts.</small>
                )}
              </div>
            ) : (
              <div className="eyebrow">
                <Cardano /> Yakusoku · Project finance
              </div>
            )}
            <div key={s.key} className={pick === 0 ? "change intro" : "change"} aria-live="polite">
              <h1>
                {one}
                <br />
                {two}
                <em>.</em>
              </h1>
              <p>{body}</p>
            </div>
            <div className="row ctas">
              <a className="btn orange" href={primary}>
                {pick === 0 && mainnetOpen && network === 'preprod' ? 'Start on Preprod' : action}
                <ArrowUpRight />
              </a>
              {pick === 0 ? (
                <a className="btn light" href="/demo"><Play />Watch demo</a>
              ) : (
                <a className="btn light" href={pick === 5 ? path('governance') : path('proof')}>
                  <Compass />
                  {pick === 5 ? 'See proposals' : 'Explore proof'}
                </a>
              )}
            </div>
            <a className="tryLine" href="/preprod/try">
              Try Preprod with a free test wallet <ArrowUpRight />
            </a>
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
        <section className="moves" aria-labelledby="moves-title">
          <div className="movesTop">
            <div>
              <h2 id="moves-title">How the money moves<em>.</em></h2>
              <p>{role === 'member' ? 'Follow these examples on Cardano Preprod. All three use test funds.' : positioning}</p>
            </div>
            <div className="perspective" role="group" aria-label="Choose a perspective">
              <button aria-pressed={role === 'team'} onClick={() => setRole('team')}>Run a project</button>
              <button aria-pressed={role === 'member'} onClick={() => setRole('member')}>Take part</button>
            </div>
          </div>
          <ol className="moveSteps" aria-live="polite">
            {stories.map((step, i) => {
              const [description, label, destination] = step[role]
              return (
                <li key={step.art}>
                  <Art name={step.art} />
                  <span className="kicker">0{i + 1}</span>
                  <h3>{step.title}</h3>
                  <p>{description}</p>
                  <a href={destination}>{label}<ArrowRight size={17} /></a>
                </li>
              )
            })}
          </ol>
        </section>
        <section className="moves example" aria-labelledby="example-title">
          <span className="kicker">Keta Studio · Preprod</span>
          <h2 id="example-title">Who approved Kojo’s invoice<em>?</em></h2>
          <p>Keta recorded two approvals for a payment of 2.40 test ADA. Check the approvals, then match the amount to Kojo’s wallet on Cardano. The invoice itself stays private.</p>
          <div className="row wrap">
            <a className="btn orange" href={examples.proof}>See approvals <ArrowUpRight /></a>
            <a className="btn light" href={examples.invoice}>Open receipt <ArrowUpRight /></a>
          </div>
          <a className="tryLine" href="/demo#background">Why we built Yakusoku <ArrowRight /></a>
        </section>
      </main>
    </div>
  )
}
