# COSA

**English** · [Español](COSA.md)

- [Introduction](#introduction)
- [Why COSA?](#why-cosa)
- [The five concepts](#the-five-concepts)
  - [The tree](#the-tree)
  - [The manifest](#the-manifest)
  - [The contract](#the-contract)
  - [The package](#the-package)
  - [The evidence](#the-evidence)
- [The workflow](#the-workflow)
- [The roles](#the-roles)
- [The `cosa` tool](#the-cosa-tool)
- [Features](#features)
- [What is proven and what is a hypothesis](#what-is-proven-and-what-is-a-hypothesis)
- [What COSA doesn't do](#what-cosa-doesnt-do)
- [Seed or framework?](#seed-or-framework)
- [Open questions](#open-questions)
- [Recommendations for growth](#recommendations-for-growth)
- [Glossary](#glossary)

## Introduction

COSA (*Context-Oriented Software Architecture*) is a way of organizing a repository so that an AI agent can find, understand and modify one part of the system **by reading only that part**.

The idea is simple. An agent works better, and costs less, when it receives a small amount of very precise context. So the repository has to be able to answer three questions without anyone reading all the code:

1. Where does this behavior live?
2. What does it promise, and to whom?
3. How do I know my change is right?

COSA answers the first with a **tree of domains**, the second with **contracts** and the third with **protected tests** that the agent cannot modify. All of these are text files versioned alongside the code, and a tool checks on every change that they still tell the truth.

> [!NOTE]
> COSA is at version 0.1 and is experimental. This document explains how it works; what has been demonstrated and what is still a bet are set apart in [their own section](#what-is-proven-and-what-is-a-hypothesis).

> [!NOTE]
> The example system, the contracts and the tool's output are in Spanish. This guide keeps those identifiers as they appear in the repository. In the examples, `pedidos` means orders, `cotizacion` quote, `confirmacion` confirmation, `promociones` promotions and `herramienta` tool.

## Why COSA?

Imagine you ask an agent: *"apply the discount before returning the quote total"*.

In an ordinary repository, the agent starts searching. It opens files, follows imports, reads unrelated tests, and twenty files later believes it has understood. Maybe it found the discount function that already existed; maybe it wrote another one. Maybe it touched a file it shouldn't have. You find out when you review the patch.

In a COSA repository, the same request arrives as a **package**: a short file that says what to read, which files may be edited, which existing capability must be reused and which cases have to pass. The agent reads four files, edits three, and a tool confirms that it stayed within those bounds.

That enables what really matters: the implementation work can be done by an **inexpensive model**. The expensive model, or the person, thinks once while planning; the cheap one executes within a bounded space.

## The five concepts

### The tree

Every system is organized as **system → domain → subdomain → capability**.

A *domain* groups business rules under one owner. A *capability* is a behavior that can be invoked and verified: a function, a command, a service.

```text
tienda-ejemplo
├── pedidos
│   ├── cotizacion
│   │   └── pedidos.cotizacion.calcular_total
│   └── confirmacion
│       └── pedidos.confirmacion.confirmar
└── promociones
    └── promociones.calcular_descuento
```

You can see the tree of any COSA repository with one command:

```sh
bun run cosa tree
```

The tree is logical. Directories can follow your language's conventions; what matters is that every file belongs to a domain.

### The manifest

Each domain has a manifest: a YAML file that says what it does, what it does **not** do, where its code is and what it depends on.

```yaml
id: pedidos.cotizacion
owner: equipo-pedidos
purpose: Calcular el total de una cotización            # Calculate the total of a quote
excludes: [capturar pagos, confirmar pedidos, definir reglas de descuento]
                                                        # capturing payments, confirming orders, defining discount rules
roots: [src/pedidos/cotizacion]
capabilities:
  - id: pedidos.cotizacion.calcular_total
    visibility: public
    entrypoint: src/pedidos/cotizacion/total.ts
    contract: contracts/pedidos/calcular_total.md
    checks: [contract.cotizacion.total]
    dependencies:
      - target: promociones.calcular_descuento
        kind: call
        reason: Obtener el descuento aplicable          # Get the applicable discount
```

The `excludes` line is more useful than it looks. When an agent is looking for where to put a discount rule, this manifest explicitly tells it *"not here"*.

> [!IMPORTANT]
> The manifest is not documentation that goes stale. The tool compares it with the code's actual imports: if a domain uses another without declaring it, or goes in through an internal file instead of the public entry point, validation fails.

### The contract

Each public capability has a contract: one page describing inputs, output, invariants, errors, effects and compatibility rules.

The contract is what you read when you want to *use* the capability, so that you don't have to read how it is built. It is also what the implementer reads before touching it and what the verifier reads when reviewing the patch.

### The package

A package is a task ready for an agent to execute. It is **self-contained to start and bounded to finish**.

```yaml
id: COT-014
goal: Aplicar un descuento válido antes de devolver el total de la cotización
                                        # Apply a valid discount before returning the quote total
capability: pedidos.cotizacion.calcular_total
read_first:
  - manifests/pedidos-cotizacion.yaml
  - contracts/pedidos/calcular_total.md
  - contracts/promociones/calcular_descuento.md
write_allowlist:
  - src/pedidos/cotizacion/total.ts
  - tests/unit/pedidos/cotizacion/total.test.ts
  - manifests/pedidos-cotizacion.yaml
reuse:
  decision: reutilizar                  # reuse
  candidates:
    - capability: promociones.calcular_descuento
      verdict: usar                     # use
acceptance:
  cases:
    - {subtotal: 1000, discount: 250, returns: 750}
    - {subtotal: 1000, discount: 1001, error: DESCUENTO_INVALIDO}
budgets: economico@1
stop_if: [contrato contradictorio, ruta adicional, dependencia no autorizada, límite agotado]
                                        # contradictory contract, additional path, unauthorized dependency, limit exhausted
```

Notice three things:

- **`read_first`** is everything the agent needs to read. It does not explore.
- **`write_allowlist`** is everything it may edit. Exact paths, five at most.
- **`reuse`** records which existing capabilities were examined before deciding. This avoids reinventing what is already there.

A package is **frozen** in a commit. From then on, the package, the contract and the acceptance tests cannot change: the implementer works against a fixed target.

### The evidence

Every attempt leaves a record: which model ran, on which commit, which controls passed and which didn't, how long it took and how many tokens it used.

The evidence serves two purposes. It enforces the budget, because attempts already spent stay on record even if you launch again. And it turns every task into a data point: after twenty packages you know how many a cheap model solves without help.

## The workflow

```mermaid
flowchart LR
    A[Define] --> B[Discover and plan]
    B --> C[Freeze package]
    C --> D[Implement]
    D --> E{Controls}
    E -- fail --> D
    E -- pass --> F[Verify]
    F -- favorable --> G[Integrate]
    E -- budget exhausted --> H[Escalate]
    F -- unfavorable --> D
```

In practice it is four commands:

```sh
bun run cosa find descuento          # does something useful already exist? (descuento = discount)
bun run cosa context COT-014         # does the package fit the budget?
bun run cosa run COT-014             # an agent implements it
bun run cosa verify COT-014          # another session verifies it
```

When a control fails, the implementer receives the name of the control and the end of its output, and makes a repair. If it fails twice for the same cause, or attempts or time run out, COSA **escalates**: it stops and hands the decision back to a person. It does not keep trying.

## The roles

| Role | What it does | What it doesn't do |
|---|---|---|
| **Person** | Defines what behavior is needed and approves scope changes | — |
| **Planner** | Walks the tree, decides what to reuse and prepares the package | Does not implement |
| **Implementer** | Writes the patch within the allowed paths | Does not touch the package, the acceptance tests or the policies |
| **Verifier** | Reviews the patch in a new session on a clean checkout | Does not fix; returns evidence |

The same model can play several roles in different sessions. What COSA does not allow is for whoever implements to also decide whether what they did is right.

## The `cosa` tool

| Command | What it's for |
|---|---|
| `cosa tree` | See the tree of domains and capabilities |
| `cosa find <terms>` | Look for reusable capabilities before creating one |
| `cosa context <id>` | Know what to read, in what order, and how much it weighs against the budget |
| `cosa impact <capability>` | Know who is affected if a contract changes |
| `cosa new <id>` | Draft a package, its oracle and its check for planning |
| `cosa freeze <id>` | Freeze a package that is ready |
| `cosa validate` | Check schemas, references, crossings between domains and cycles |
| `cosa scope <package>` | Check that the patch stayed within the allowed paths |
| `cosa secrets` | Detect obvious secrets |
| `cosa run <package>` | Launch the implementer, and repair or escalate according to the budget |
| `cosa verify <package>` | Verify a candidate and issue a verdict |
| `cosa evidence <id>` | Copy a package's evidence into the repository |

> [!NOTE]
> `cosa impact` was not written by a person. It was the first package implemented by an agent within COSA's own workflow.

## Features

**Progressive discovery.** The agent reads in a fixed order: index, manifest, contract and tests, and only at the end the implementation. It stops when it knows enough.

**Recorded reuse.** Before creating a capability, you have to write down which candidates were examined and why they were discarded.

**Verifiable boundaries.** Domains communicate only through public, declared entry points. There can be no cycles between sibling domains.

**Exceptions that expire.** Inherited violations are recorded with an owner and a date. Once expired, they block.

**Budgets.** Each profile sets context, editable paths, attempts, time and money. The budget belongs to the package and is not reset by relaunching.

**Protected tests.** Acceptance tests live apart from working tests. The implementer may edit the latter, never the former.

**Scope control.** It compares the patch with the package as it was frozen, not with whatever is in the working tree.

**Independent verification.** It runs on a clean checkout and in another session. A failed control means an unfavorable verdict, no discussion.

**Self-construction.** The `cosa` tool is one more domain in the repository, with its own contracts and tests, and it is changed through packages.

**The one who measures doesn't measure itself.** If a patch modifies the tool, verification uses the *previous* version of the tool. An agent cannot approve itself by weakening the control.

**No lock-in.** Version control and the agent runtime sit behind interfaces. By default they are git and [fx](https://fx.sh); changing either one means touching one file. It does not depend on a model provider.

**Self-restraint of the principal agent.** The agent that talks with the person follows a role that forbids it from implementing. In Claude Code, a hook also prevents it from editing the implementer's code and makes it ask for approval before touching policies.

**Partial adoption.** It can be applied to part of a repository by declaring the perimeter.

## What is proven and what is a hypothesis

COSA makes strong claims, and it is worth being clear about which ones have support.

**Proven in this repository**

- The tool detects what it says it detects: undeclared crossings, access to internal files, cycles, out-of-scope patches, attempts to touch protected tests. There are automated tests for each case.
- A patch that disables its own scope control is still rejected by verification.
- The full workflow works with real agents. `COSA-001` was implemented by GPT-6 Luna through fx in two attempts and under two minutes. `COSA-002` was planned by fx, implemented by Luna in one attempt and verified by GPT-6 Sol with a favorable verdict. `COSA-003` gave the verifier the results of the controls and a rule for when there is no CI; Luna implemented it in one attempt and Sol approved it. `COSA-004` made `cosa verify` refuse to verify without a patch; Luna implemented it in one attempt, Sol approved it, and the runs were launched from the command line, without a principal agent.

**Still a hypothesis**

The specification poses four, and none has been measured:

| | Hypothesis |
|---|---|
| H1 | COSA reduces the context an inexpensive model needs |
| H2 | COSA makes it possible to complete work with an inexpensive model at a lower cost |
| H3 | Discovery improves reuse |
| H4 | The context of a local change grows little as the repository grows |

One successful package does not prove any of them. For that, the specification defines a comparative pilot: the same application organized in two ways, twelve tasks, two models, three repetitions.

> [!WARNING]
> COSA has never been applied to a real project. Everything above happened on an example with three domains and on the tool itself.

## What COSA doesn't do

- **It doesn't replace the planner's judgment.** A badly conceived package produces a correct patch for the wrong problem.
- **It doesn't verify crossings that aren't imports.** Events, shared data and configuration are declared but not checked.
- **It doesn't control cost.** Attempts and time, yes; the money limit is declared but not enforced.
- **It doesn't plan on its own.** Preparing a package is still manual work.
- **It doesn't restrict the agent while it works.** Scope is checked afterwards, on the patch.
- **It doesn't work as is outside TypeScript and JavaScript.** Import analysis is the only part tied to the language.

## Seed or framework?

Today three different things live under the same name, and it is worth separating them:

| What | What it is | Name that fits |
|---|---|---|
| The rules | Tree, manifests, contracts, packages, roles, controls | **Specification** |
| The program | The `cosa` tool | **Tool** or CLI |
| This repository | The tool plus an example, ready to copy | **Seed** or reference implementation |

*Framework* describes the whole well if it is understood as a **framework for working**: a method plus the tools to apply it. In that sense, yes, COSA is more a framework than a seed.

There is a nuance. In software, *framework* usually means code inside which your application runs, like Laravel or Next.js. COSA is not that: your application imports nothing from COSA and does not run inside it. COSA looks at your repository from the outside.

The proposal: call the complete framework **COSA**, and reserve *seed* for what this repository is today, a starting point to copy. Once the tool can be installed without copying the repository, the word *seed* is no longer needed.

## Open questions

To discuss before deciding on next steps:

1. **Who writes the manifests in a project that already exists?** If it takes days, almost nobody will adopt it. Does an agent generate them and a person review them?
2. **Does the cost of maintaining manifests and contracts pay off?** This is the underlying question, and only the pilot answers it.
3. **How much of the benefit comes from the architecture and how much from simply writing good packages?** The specification's 2 × 2 pilot exists to separate those two things.
4. **What is the right package size?** Five paths and 12,000 tokens are proposed values, not measured ones.
5. **Is the verifier needed as an agent,** or are automated controls plus a person at integration enough?
6. **Who is COSA for?** A solo developer with several projects, a studio, a large team? The answer changes what to build first.

## Recommendations for growth

In order of impact on whether someone else can use COSA:

1. **Separate the tool from the seed.** Today, adopting COSA means copying this repository, tool included, and each copy stays frozen at the version it copied. The tool has to be installable and updatable as a package, with the example repository left as a minimal template.
2. **A one-afternoon adoption path.** A command that, on an existing repository, proposes domains and generates draft manifests. Without this, the first impression is a list of files to write.
3. **A documented real case.** A small project of one's own, with numbers: how many packages, how many passed without help, how much it cost. It is worth more than any explanation.
4. **Run a reduced version of the pilot.** Even with four tasks instead of twelve, to get the first data on the hypotheses.
5. **An English version** of this document and the README. Done, ahead of the real case it was meant to wait for.
6. **A place for discussion.** Turn on Discussions in the repository or publish this guide as a page, with the open questions as topics.
7. **Decide on the name** using the table above, and rename the repository if appropriate before it has inbound links.

## Glossary

| Term | Term in the repository | Meaning |
|---|---|---|
| **Capability** | *capacidad* | Behavior that can be invoked and verified, with an owner |
| **Domain** | *dominio* | Grouping of business rules and responsibilities |
| **Manifest** | *manifiesto* | File that declares what a domain does, where it is and what it depends on |
| **Contract** | *contrato* | Public description of what a capability promises |
| **Package** | *paquete* | Bounded, self-contained task ready for an agent |
| **Freeze** | *congelar* | Fix the package, contract and acceptance tests in a commit |
| **Oracle** | *oráculo* | Protected acceptance tests against which a patch is measured |
| **Candidate** | *candidato* | Commit with the implementer's patch, pending verification |
| **Verdict** | *dictamen* | Result of verification: favorable, unfavorable or pending |
| **Escalate** | *escalar* | Stop and hand the decision back to a person |
| **Budget profile** | *perfil de presupuesto* | Limits on context, paths, attempts, time and money |
| **Perimeter** | *perímetro* | Part of the repository where COSA applies |

---

To continue (all in Spanish): the [specification](../cosa/SPEC.md) has the complete rules, [DECISIONES](DECISIONES.md) explains what had to be resolved when implementing it, and [FASE-2](FASE-2.md) keeps the record of what is being built now.
