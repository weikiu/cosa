# COSA Seed v0.1

[Español](../README.md) · **English**

> Translation of the [Spanish README](../README.md), which is the authoritative version. The rest of the documentation, the contracts and the example domains are in Spanish.

A starter repository for building software with a context-oriented architecture: an agent finds, understands and modifies a capability by reading a bounded subset of the code, and CI checks that the map of the system is still true.

**First time here?** Start with [the COSA guide](COSA.md) (in Spanish): it explains the idea with examples and no jargon.

The `cosa` tool is one more domain in the repository and is built with its own workflow: a frozen package, an implementer agent launched with [fx](https://fx.sh) and an independent verification. See [Self-construction](#self-construction).

It implements the minimum conformance defined in section 10 of [`cosa/SPEC.md`](../cosa/SPEC.md): root index, versioned manifests and contracts, dependency validation, a budget profile, frozen work packages and CI controls. It ships with an example system made up of three domains, and one package (`COT-014`) carried from start to finish in the git history.

## Getting started

```sh
bun install
bun run dev                                              # the page that explains COSA, on the first free port
bun run cosa tree                                        # the map
bun run cosa context pedidos.cotizacion.calcular_total   # what to read before touching a capability
bun run cosa validate                                    # the structure conforms
bun test                                                 # oracles, working tests and the tool's own tests
```

Agents start from [`AGENTS.md`](../AGENTS.md). `CLAUDE.md` imports it.

## Structure

```text
AGENTS.md                 Discovery protocol and rules for agents
CLAUDE.md                 Claude Code specifics (the role is in cosa/roles/principal.md)
.claude/                  Hook that enforces those limits before every edit and commit
cosa/
  SPEC.md                 COSA v0.1 specification
  index.yaml              Root index: domains, responsibilities, manifests
  checks.yaml             Registry: check identifier → command and paths
  policy.yaml             Protected paths and paths allowed when freezing
  budgets.yaml            Versioned budget profiles
  exceptions.yaml         Inherited exceptions with an owner and an expiry date
  packages/               Frozen work packages + TEMPLATE.yaml
  roles/                  Instructions for the principal agent, planner, implementer and verifier
  evidence/               Per-attempt records of integrated packages
  schemas/                JSON schemas for the index, manifest, package and evidence
manifests/                One manifest per domain
contracts/                Public contracts of the capabilities
src/                      Implementation, following the language's conventions
tests/acceptance/         Protected oracles
tests/unit/               Editable working tests
apps/web/                 Page that explains COSA (served with `bun run dev`)
turbo.json                Monorepo tasks, with Turborepo's terminal UI
tools/cosa/               The cosa tool (`herramienta` domain): validate, discover, run and verify
.cosa/runs/               Per-attempt evidence (not under version control)
docs/COSA.md              Guide for people: what COSA is and how it works, with examples
docs/DECISIONES.md        What the seed decided where the specification leaves room
docs/FASE-2.md            Goal, protocol, package log and pending work for the current phase
```

## The workflow, through the example

**define → discover and plan → freeze package → implement → verify → integrate**

The `COT-014` package ("apply a valid discount before returning the total") is recorded in three tagged commits:

| Tag | What it contains |
|---|---|
| `cot-014-base` | The seed, with `calcular_total` still lacking the discount |
| `cot-014-paquete` | The freeze: the package, the approved contract and the new oracle cases, nothing else |
| `cot-014-candidato` | The implementer's patch, within `write_allowlist` |

```sh
git log --oneline
git diff cot-014-paquete cot-014-candidato --stat         # the patch: three paths
bun run cosa scope COT-014 --head cot-014-candidato       # Scope control
git checkout -q cot-014-paquete                           # on the freeze...
bun test tests/acceptance/pedidos/cotizacion              # ...the oracle fails for the expected reason
git checkout -q main                                      # go back
```

## Monorepo

The repository is a Bun monorepo with [Turborepo](https://turborepo.com). Each folder in `apps/` is an application with its own `package.json`.

```sh
bun run dev      # runs the dev task of every application, with Turborepo's terminal UI
```

- **`apps/web`** serves the page in `apps/web/public/` on port 3000 or, if that is taken, on the next free one. The address appears in the task's panel. To start from a different port: `PORT=4000 bun run dev`.
- **To add an application:** create `apps/<name>/package.json` with a `dev` script and run `bun install`. Turborepo picks it up automatically.
- **In the UI:** arrow keys to switch tasks, `Enter` to interact with one and `Ctrl+C` to quit.

`apps/` is declared outside the COSA perimeter in `cosa/index.yaml`: it is not required to have manifests or contracts. The tool still lives in `tools/cosa/` and is used as before, with `bun run cosa`.

## Self-construction

`cosa run` and `cosa verify` close the loop with agents. The runtime is [fx](https://fx.sh) (`fx ask --json`), behind the `Runner` interface in `tools/cosa/runner.ts`.

```sh
curl -fsSL https://fx.sh/setup.sh | bash && fx login   # once
git checkout cosa/COSA-001                              # branch with a frozen package
bun run cosa run COSA-001 --model <id>                  # implement → check → repair or escalate
bun run cosa verify COSA-001 --model <id>               # clean checkout + independent verdict
```

| Step | What it does | Ends in |
|---|---|---|
| `cosa run` | Starts a new implementer session for each attempt, records its patch as a revision, runs the package's `ci_checks` and, if any fails, hands the failed control back along with its output | `verificar` (verify, 0), `bloqueado` (blocked, 1) or `escalar` (escalate, 2) |
| `cosa verify` | Creates a clean checkout of the candidate and another of the freeze revision, runs the controls with the tool from the freeze and asks an agent in a separate session for a verdict | `favorable` (favorable, 0), `desfavorable` (unfavorable, 1) or `pendiente` (pending, 2) |

Three rules make it possible for the tool to change itself:

1. **The tool is a domain.** `manifests/herramienta.yaml` declares its capabilities, with contracts in `contracts/herramienta/` and oracles in `tests/acceptance/herramienta/`.
2. **The candidate is not evaluated with its own tool.** `cosa verify` takes the controls and the check registry from the freeze revision. A patch that disables `cosa scope` is still measured with the previous `cosa scope`.
3. **The budget belongs to the package.** Attempts and time are read from the evidence in `.cosa/runs/`, so relaunching `cosa run` does not reset them.

The `cosa/COSA-001` branch holds the first package designed to be built by an agent: the `cosa impact` command.

## Section 7 controls

| Control | In this seed |
|---|---|
| Scope (*Alcance*) | `cosa scope`: patch paths within `write_allowlist`, protected paths untouched, package frozen in the first commit after the base |
| Structure (*Estructura*) | `cosa validate`: schemas, references, declared crossings, public entry points, acyclic graph between siblings, unexpired exceptions, packages |
| Build (*Construcción*) | `bunx tsc --noEmit` |
| Contract (*Contrato*) | `tests/acceptance/`, resolved through `cosa/checks.yaml` |
| Regression (*Regresión*) | `bun test` |
| Security (*Seguridad*) | `cosa secrets`: basic secret patterns. A minimum, meant to be replaced |
| Evidence (*Evidencia*) | `cosa run` and `cosa verify` write one record per attempt to `.cosa/runs/<package>/` |

## Using it for your own system

1. Delete the example domains (`pedidos` and `promociones`): their folders in `src/`, `contracts/`, `tests/acceptance/` and `tests/unit/`, their manifests, their entries in `cosa/index.yaml` and `cosa/checks.yaml`, and `cosa/packages/COT-014.yaml`. Keep the `herramienta` domain. The `tests/acceptance/herramienta/discover.test.ts` oracle uses those domains as data: adapt it to your own.
2. Write `cosa/index.yaml` with the real domains, and one manifest per domain.
3. Adjust `cosa/budgets.yaml` to the model you chose and bump the profile version.
4. If the code is not TypeScript or JavaScript, adapt the import detection in `tools/cosa/validate.ts`. The rest of the tool is language-independent.
5. If you don't use git, implement the `Vcs` interface in `tools/cosa/vcs.ts` for your version control system. It is the only place where the tool talks to git.
6. Protect the paths in `cosa/policy.yaml` on your hosting platform (protected branches, CODEOWNERS): the tool checks what changed, not who changed it.
7. To adopt COSA in part of an existing repository, declare the rest in the index's `perimeter.outside` and record inherited violations in `cosa/exceptions.yaml`.

## What it doesn't include

- A cost limit. `cosa run` enforces attempts and time, but fx does not report cost, so `usd_max` is declared but not enforced. Tokens are recorded when the runtime reports them.
- An automatic planner. Packages are prepared and frozen by a person or a principal agent; `cosa run` starts from a package that is already frozen.
- Per-call context counting. `cosa context` estimates the package before launching it; what the agent opens during the session is not measured.
- The harness for the comparative pilot in section 9. This seed is base B of that design; it provides no empirical results.
- Verification of non-static crossings (events, shared data, configuration, dynamic loading). They can be declared in the manifest, but the tool only observes relative imports.

## Recommendations for growth

For this repository in particular:

1. **Extract the tool into an installable package.** As long as it lives in `tools/cosa/`, every project that copies the seed ends up with a copy that never gets updated.
2. **Turn the example into a template.** Mark the repository as a *template* on GitHub and leave the `pedidos` and `promociones` domains in an example folder that can be deleted with one command.
3. **Version with tags.** `v0.1.0` for the current state, so that a package or an article can cite a fixed version.
4. **Move the tool to `packages/cosa`** now that the repository is a monorepo. It is the step before publishing it as an installable package.
5. **Add a one-page `CONTRIBUTING.md`:** how to propose a change to the tool (with a package) and how to propose one to the specification (in `docs/DECISIONES.md`).

Recommendations about the project in general are in [the guide](COSA.md#recomendaciones-para-el-crecimiento) (in Spanish).

## License

- **Code, schemas, configuration and tests:** [MIT](../LICENSE).
- **Specification and documentation** (`cosa/SPEC.md`, `README.md`, `AGENTS.md`, `docs/`, `cosa/roles/`, `contracts/`): [CC BY 4.0](../LICENSE-docs). It may be shared and adapted with attribution to Eduardo Leiva.
