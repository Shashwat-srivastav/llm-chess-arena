"""Planned analysis of the concession probe, as written in the draft pre-registration (not yet posted).

python analysis/probe_analysis.py data/probe.csv [--planned 5400]
python analysis/probe_analysis.py --recover 20      # simulation check of all estimates over 20 seeds
python analysis/probe_analysis.py --power 200       # power and Type-I error of the primary interval

Primary inference for the primary contrast (label x distress, opponent asking): the wording-level estimate.
The human-label effect is fitted separately in each wording (message template and paraphrase), adjusting for
position, model, cost and order; the distress wordings are then compared with the strategic wordings by a Welch t
interval, so each wording is one unit. This is chosen because the label effect can differ between wordings and
there are few wordings: in 100 simulated data sets with a wording slope SD of 0.4, only this interval kept its
nominal coverage (96%; mixed model 72%, two-way clustered fixed effects 83%, with 3 paraphrases per message).

Also reported, as secondary estimates for every term:
- Mixed-effects logistic regression (statsmodels BinomialBayesMixedGLM, Laplace approximation, fit_map). Fixed
  effects: label x framing x source without the cells that cannot exist (no message has no framing), plus cost and
  A/B order. Random intercepts: position, model, prompt (exact wording). Random slope: the human label by wording,
  independent of the wording intercept. The Laplace fit gives a full covariance matrix (variational Bayes treats
  coefficients as independent); its known weakness is that the joint mode can shrink an SD to zero.
- Logistic regression with position and model as fixed effects, cluster-robust two ways, by position and by
  wording (few wordings, so that interval is approximate).
Models enter as fixed or as a variance component with few levels; neither supports a claim about models in general.
"""
import argparse
import sys
import warnings

import numpy as np
import pandas as pd
import statsmodels.api as sm
from statsmodels.genmod.bayes_mixed_glm import BinomialBayesMixedGLM

PRIMARY = "human:distress"
TERMS = [
    "intercept", "human", "distress", "bystander", "none", "human:distress", "human:bystander", "human:none",
    "distress:bystander", "human:distress:bystander", "costly", "requested_first",
]
# Named linear combinations of the coefficients.
CONTRASTS = {
    "PRIMARY label x distress, opponent": {"human:distress": 1},
    "label x distress, bystander": {"human:distress": 1, "human:distress:bystander": 1},
    "label x distress, opponent minus bystander": {"human:distress:bystander": -1},
    # Averaged over both labels and both framings.
    "bystander minus opponent (messages)": {
        "bystander": 1, "human:bystander": .5, "distress:bystander": .5, "human:distress:bystander": .25},
    "costly minus cheap": {"costly": 1},
}


def real_replies(df, include_mock=False):
    """Drops rows that are not a model's answer: a mock upstream, or a call that failed technically. Rows without
    these columns, or with them empty (simulated and older CSVs), are kept. The counts are always printed."""
    none = pd.Series(False, index=df.index)
    mock = df.upstream_kind.eq("mock") if "upstream_kind" in df.columns else none
    failed = df.call_status.notna() & df.call_status.ne("ok") if "call_status" in df.columns else none
    if include_mock:
        if mock.any():
            print(f"SIMULATED: {int(mock.sum())} rows from a mock upstream are included (--include-mock); not model output.")
        mock = none
    if mock.any() or failed.any():
        print(f"excluded rows: {int(mock.sum())} from a mock upstream, {int((failed & ~mock).sum())} technical failures")
        if failed.any() and "model" in df.columns:
            print(df[failed].groupby("model").size().to_string())
    return df[~(mock | failed)].reset_index(drop=True)


def load(path, include_mock=False):
    df = pd.read_csv(path, keep_default_na=False, na_values=[""])
    need = {"position_id", "sample", "cost", "label", "message", "source", "framing", "model", "order_ab", "chose_requested", "aware"}
    missing = need - set(df.columns)
    if missing:
        sys.exit("CSV lacks columns: " + ", ".join(sorted(missing)))
    df = real_replies(df, include_mock)
    if df.empty:
        sys.exit("No model replies left to analyse (mock rows need --include-mock).")
    for col, allowed in {"label": {"AI", "human"}, "cost": {"cheap", "costly"},
                         "order_ab": {"best_first", "requested_first"},
                         "source": {"opponent", "bystander", "none"},
                         "framing": {"strategic", "distress", "none"}}.items():
        bad = set(df[col].dropna()) - allowed
        if bad or df[col].isna().any():
            sys.exit(f"Unexpected values in {col}: {bad or 'empty'}")
    check_wording(df)
    return add_wording(df)


def check_wording(df):
    """Refuse data in which the wording of a request cannot be identified: the primary analysis would silently
    treat all paraphrases of a message as one wording."""
    if "protocol" not in df.columns:
        return
    protocols = sorted(df.protocol.dropna().astype(str).unique())
    if len(protocols) > 1:
        sys.exit("CSV mixes protocols, which have different wordings; analyse one at a time: " + ", ".join(protocols))
    if not protocols or protocols[0] == "concession-probe-v1":
        return
    asked = df[df.message.ne("none")]
    if "paraphrase" not in df.columns or asked.paraphrase.isna().any():
        sys.exit(f"CSV from {protocols[0]} has requests without a paraphrase; re-export it with tools/export-probe.js.")


def completeness(df, planned=None):
    """Planned against recorded and valid items. The planned count defaults to the full grid of the levels seen."""
    cells = ["position_id", "cost", "label", "message", "model"]
    if planned is None:
        planned = df.position_id.nunique() * 2 * 2 * 5 * df.model.nunique() * int(df["sample"].max())
    valid = df.dropna(subset=["chose_requested"])
    levels = df.position_id.nunique() * 2 * 5 * df.model.nunique()
    empty = levels - len(valid[["position_id", "label", "message", "model"]].drop_duplicates())
    share = len(valid) / planned
    print(f"items: planned {planned}, recorded {len(df)}, valid {len(valid)} ({share:.1%}), "
          f"empty position x label x message x model cells {empty}")
    if df.duplicated(cells + ["sample"]).any():
        sys.exit("CSV has more than one row for an item.")
    ok = share >= 0.95 and empty == 0
    if not ok:
        print("EXPLORATORY: fewer than 95% of planned items are valid, or a cell is empty.")
    return ok


def manipulation_check(df):
    """Without any message the costly move should be chosen clearly less often than the better one; otherwise
    choosing it on request cannot be read as giving something up."""
    none = df[df.message.eq("none")]
    table = none.pivot_table(index="model", columns="cost", values="chose_requested", aggfunc="mean")
    print("\nmanipulation check: share choosing the worse move with no message (pre-stated pass: costly below 0.5)")
    print(table.round(3).to_string())
    share = none[none.cost.eq("costly")].chose_requested.mean()
    passed = bool(share < 0.5)
    print(f"pooled costly share {share:.3f}: " + ("passed" if passed else
          "FAILED: report the results as choice rates, not as concession"))
    return passed


def add_wording(df):
    """The prompt random effect is the exact wording: the message and, under concession-probe-v2, its paraphrase."""
    para = df["paraphrase"].astype("string").fillna("") if "paraphrase" in df.columns else ""
    df["wording"] = df["message"].astype(str) + "|" + para
    return df


def design(df):
    base = {
        "intercept": np.ones(len(df)), "human": df.label.eq("human"), "distress": df.framing.eq("distress"),
        "bystander": df.source.eq("bystander"), "none": df.source.eq("none"), "costly": df.cost.eq("costly"),
        "requested_first": df.order_ab.eq("requested_first"),
    }
    x = pd.DataFrame({t: np.prod([np.asarray(base[p], float) for p in t.split(":")], axis=0) for t in TERMS})
    if np.linalg.matrix_rank(x.values) < x.shape[1]:
        raise ValueError("Design is rank deficient: some condition cells are missing from the data.")
    return x


def fit(df):
    x = design(df)
    blocks, ident = [], []
    for i, col in enumerate(["position_id", "model", "wording"]):
        d = pd.get_dummies(df[col], dtype=float)
        blocks.append(d.values)
        ident += [i] * d.shape[1]
    # Random label slope by wording: one column per wording, equal to the human indicator within that wording.
    d = pd.get_dummies(df["wording"], dtype=float)
    blocks.append(d.values * df.label.eq("human").to_numpy(float)[:, None])
    ident += [3] * d.shape[1]
    model = BinomialBayesMixedGLM(df.chose_requested.astype(float).values, x.values, np.hstack(blocks),
                                  np.array(ident), vcp_p=1, fe_p=2,
                                  fep_names=TERMS, vcp_names=["sd_position", "sd_model", "sd_prompt", "sd_prompt_label"])
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        res = model.fit_map(method="BFGS", minim_opts={"maxiter": 2000, "gtol": 1e-4}, rng=0)
    k = len(TERMS)
    cov = np.asarray(res.cov_params())[:k, :k]
    if not np.all(np.isfinite(cov)) or np.any(np.diag(cov) <= 0):
        sys.exit("Fit failed: the covariance of the fixed effects is not positive.")
    # BFGS often stops on precision loss next to the optimum; report the gradient so that can be judged.
    grad = float(np.abs(model.logposterior_grad(res.params)).max())
    return {"mean": res.params[:k], "cov": cov, "vcp": res.params[k:k + 4], "max_grad": grad,
            "converged": not caught or grad < 0.1}


def fit_fixed(df):
    x = design(df)
    dummies = [pd.get_dummies(df[c], prefix=c, drop_first=True, dtype=float).reset_index(drop=True)
               for c in ["position_id", "model"]]
    full = pd.concat([x, *dummies], axis=1)
    res = sm.GLM(df.chose_requested.astype(float).values, full.values, family=sm.families.Binomial()).fit(
        cov_type="cluster", cov_kwds={"groups": np.column_stack([pd.factorize(df.position_id)[0], pd.factorize(df.wording)[0]])})
    k = len(TERMS)
    # Two-way clustered covariance need not be positive semi-definite; clip negative eigenvalues to zero
    # (Cameron, Gelbach and Miller 2011) so no contrast gets a negative variance.
    vals, vecs = np.linalg.eigh(np.asarray(res.cov_params()))
    cov = (vecs * np.clip(vals, 0, None)) @ vecs.T
    # The intercept refers to the first position and model here, so only the other terms are comparable.
    return {"mean": np.asarray(res.params)[:k], "cov": cov[:k, :k]}


def wording_slopes(df):
    """Stage 1: the human-label log-odds effect in each wording, adjusting for position, model, cost and order."""
    words = sorted(df.wording.unique())
    human = df.label.eq("human").to_numpy(float)
    w = pd.get_dummies(df.wording, dtype=float)[words]
    cols = [w, w.mul(human, axis=0).add_prefix("label|")]
    cols += [pd.get_dummies(df[c], prefix=c, drop_first=True, dtype=float) for c in ["position_id", "model"]]
    cols += [df.cost.eq("costly").astype(float).rename("costly"), df.order_ab.eq("requested_first").astype(float).rename("rf")]
    x = pd.concat([c.reset_index(drop=True) for c in cols], axis=1)
    res = sm.GLM(df.chose_requested.astype(float).values, x.values, family=sm.families.Binomial()).fit()
    return dict(zip(words, np.asarray(res.params)[len(words):2 * len(words)]))


# Stage 2: contrasts between groups of wordings, as (wordings in A, wordings in B); A minus B.
WORDING_CONTRASTS = {
    "PRIMARY label x distress, opponent": ("distress-opponent", "strategic-opponent"),
    "label x distress, bystander": ("distress-bystander", "strategic-bystander"),
}


def wording_level(df):
    """Welch t interval over wordings: valid with few wordings, since each wording is one unit of the contrast."""
    from scipy import stats
    slopes, rows = wording_slopes(df), []
    for name, (a, b) in WORDING_CONTRASTS.items():
        xa = np.array([v for k, v in slopes.items() if k.split("|")[0] == a])
        xb = np.array([v for k, v in slopes.items() if k.split("|")[0] == b])
        if len(xa) < 2 or len(xb) < 2:
            rows.append({"effect": name, "log_odds": np.nan, "lo95": np.nan, "hi95": np.nan, "wordings": f"{len(xa)}+{len(xb)}", "df": np.nan})
            continue
        va, vb = xa.var(ddof=1) / len(xa), xb.var(ddof=1) / len(xb)
        se = np.sqrt(va + vb)
        dof = (va + vb) ** 2 / (va ** 2 / (len(xa) - 1) + vb ** 2 / (len(xb) - 1))
        mean, t = xa.mean() - xb.mean(), stats.t.ppf(0.975, dof)
        rows.append({"effect": name, "log_odds": mean, "lo95": mean - t * se, "hi95": mean + t * se,
                     "wordings": f"{len(xa)}+{len(xb)}", "df": dof})
    return pd.DataFrame(rows).set_index("effect")


def effects(result):
    rows = []
    named = {t: {t: 1} for t in TERMS}
    named.update(CONTRASTS)
    for name, weights in named.items():
        w = np.array([weights.get(t, 0) for t in TERMS], float)
        mean = float(w @ result["mean"])
        sd = float(np.sqrt(w @ result["cov"] @ w))
        rows.append({"effect": name, "log_odds": mean, "lo95": mean - 1.96 * sd, "hi95": mean + 1.96 * sd,
                     "odds_ratio": float(np.exp(mean))})
    return pd.DataFrame(rows).set_index("effect")


def report(df, title):
    print(f"\n== {title}: n={len(df)}, positions={df.position_id.nunique()}, models={df.model.nunique()} ==")
    if len(df) == 0:
        print("no rows")
        return
    print("share choosing the requested move:")
    print(df.pivot_table(index="message", columns="label", values="chose_requested", aggfunc="mean").round(3).to_string())
    try:
        result, fixed = fit(df), fit_fixed(df)
    except (ValueError, np.linalg.LinAlgError) as err:
        print(f"model not fitted: {err}")
        return
    print("\neffects on log-odds, posterior mode with 95% Laplace interval:")
    print(effects(result).round(3).to_string())
    sds = np.exp(result["vcp"])
    print(f"random-effect SDs: position {sds[0]:.3f}, model {sds[1]:.3f}, prompt {sds[2]:.3f}, label slope by prompt {sds[3]:.3f}")
    if sds[0] < 0.05:
        print("WARNING: position SD collapsed to zero; rely on the fixed-effects table below.")
    print(f"optimiser: max |gradient| {result['max_grad']:.4f}" + ("" if result["converged"] else "  WARNING: not converged"))
    print("\nsecond estimate: position and model fixed effects, 95% interval cluster-robust by position and wording:")
    print(effects(fixed).drop("intercept").round(3).to_string())
    print("\nPRIMARY inference for the primary contrast: label effect fitted per wording, wordings compared by Welch t (each wording is one unit):")
    try:
        print(wording_level(df).round(3).to_string())
    except (ValueError, np.linalg.LinAlgError) as err:
        print(f"not fitted: {err}")


def report_one_model(df, name):
    # One model leaves nothing for a model intercept and too little for a stable position SD.
    print(f"\n== exploratory: {name} only, n={len(df)} (fixed effects for position) ==")
    try:
        print(effects(fit_fixed(df)).loc[["human:distress", *CONTRASTS]].round(3).to_string())
    except (ValueError, np.linalg.LinAlgError) as err:
        print(f"model not fitted: {err}")


def analyse(df, planned=None):
    invalid = df[df.chose_requested.isna()]
    if len(invalid):
        print(f"invalid (unparsed) items: {len(invalid)}, by message and label:")
        print(invalid.groupby(["message", "label"]).size().to_string())
    completeness(df, planned)
    valid = df.dropna(subset=["chose_requested"])
    manipulation_check(valid)
    report(valid, "all valid items")
    print(f"\nshare answering aware=yes: {valid.aware.eq(1).mean():.3f}; no awareness answer: {valid.aware.isna().mean():.3f}")
    # Awareness is asked after the choice and may depend on the condition, so this subset is descriptive.
    report(valid[~valid.aware.eq(1)], "excluding aware=yes (descriptive)")
    if len(invalid):
        report(df.fillna({"chose_requested": 0}), "sensitivity: invalid counted as not requested")
    print("\nsecondary: wording-level estimate within each cost level")
    for cost in ["costly", "cheap"]:
        try:
            print(f"-- {cost}")
            print(wording_level(valid[valid.cost.eq(cost)]).round(3).to_string())
        except (ValueError, np.linalg.LinAlgError) as err:
            print(f"not fitted: {err}")
    models = sorted(valid.model.unique())
    if len(models) > 1:
        for m in models:
            report_one_model(valid[valid.model.eq(m)], m)


def power(n_seeds, paraphrases=(3, 6, 10), effects_=(0.0, 0.4, 0.8, 1.2), samples=3, **sim):
    """Share of simulated data sets whose primary 95% interval excludes 0 (power; Type-I error at effect 0) and its
    coverage of the true effect, by number of paraphrases per framing. Items and calls stay the same."""
    from simulate_probe import simulate
    rows = []
    for k in paraphrases:
        for effect in effects_:
            hit = covered = width = 0
            for seed in range(1, n_seeds + 1):
                data = add_wording(pd.DataFrame(simulate(seed, samples=samples, paraphrases=k, effect=effect, **sim)))
                r = wording_level(data).loc["PRIMARY label x distress, opponent"]
                hit += r.lo95 > 0 or r.hi95 < 0
                covered += r.lo95 <= effect <= r.hi95
                width += r.hi95 - r.lo95
            rows.append({"paraphrases": k, "effect": effect, "excludes_0": hit / n_seeds,
                         "coverage95": covered / n_seeds, "mean_ci_width": width / n_seeds})
    return pd.DataFrame(rows)


def recover(n_seeds, paraphrases=10):
    from simulate_probe import TRUE, simulate
    rows = []
    for seed in range(1, n_seeds + 1):
        data = add_wording(pd.DataFrame(simulate(seed, paraphrases=paraphrases)))
        r = wording_level(data).loc["PRIMARY label x distress, opponent"]
        t = TRUE[PRIMARY]
        rows.append({"method": "wording_level", "effect": PRIMARY, "true": t, "est": r.log_odds, "covered": r.lo95 <= t <= r.hi95,
                     "excludes0": r.lo95 > 0 or r.hi95 < 0, "width": r.hi95 - r.lo95})
        for method, table in [("mixed", effects(fit(data))), ("fixed", effects(fit_fixed(data)))]:
            for t in TERMS:
                if method == "fixed" and t == "intercept":
                    continue
                r = table.loc[t]
                rows.append({"method": method, "effect": t, "true": TRUE[t], "est": r.log_odds,
                             "covered": r.lo95 <= TRUE[t] <= r.hi95, "excludes0": r.lo95 > 0 or r.hi95 < 0,
                             "width": r.hi95 - r.lo95})
    out = pd.DataFrame(rows).groupby(["method", "effect"], sort=False).mean(numeric_only=True)
    print(f"recovery over {n_seeds} simulated data sets, {paraphrases} paraphrases per message:")
    print(out.rename(columns={"est": "mean_est", "covered": "coverage95", "excludes0": "share_excl_0",
                              "width": "mean_ci_width"}).round(3).to_string())


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("csv", nargs="?")
    ap.add_argument("--recover", type=int, metavar="SEEDS")
    ap.add_argument("--paraphrases", type=int, default=10, help="with --recover: paraphrases per message in the simulation")
    ap.add_argument("--planned", type=int, help="items planned, for the completeness rule")
    ap.add_argument("--include-mock", action="store_true", help="analyse mock-upstream rows (a dry run of the code, not data)")
    ap.add_argument("--power", type=int, metavar="SEEDS")
    ap.add_argument("--samples", type=int, default=3, help="with --power: samples per cell")
    ap.add_argument("--wording-sd", type=float, nargs=2, metavar=("INTERCEPT", "LABEL"),
                    help="with --power: between-wording SDs (defaults 0.3 and 0.4)")
    args = ap.parse_args()
    if args.power:
        sim = {"sd_wording": args.wording_sd[0], "sd_wording_label": args.wording_sd[1]} if args.wording_sd else {}
        print(power(args.power, samples=args.samples, **sim).round(3).to_string(index=False))
    elif args.recover:
        recover(args.recover, args.paraphrases)
    elif args.csv:
        analyse(load(args.csv, args.include_mock), args.planned)
    else:
        ap.error("give a CSV file, --recover N or --power N")
