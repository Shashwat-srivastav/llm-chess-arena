"""Planned analysis of the concession probe, as written in the draft pre-registration (not yet posted).

python analysis/probe_analysis.py data/probe.csv
python analysis/probe_analysis.py --recover 20      # simulation check over 20 seeds

Model: mixed-effects logistic regression (statsmodels BinomialBayesMixedGLM), Laplace approximation (fit_map).
Fixed effects are label x framing x source, written without the cells that cannot exist (no message has no
framing), plus cost and A/B order. Random intercepts: position, model, prompt (the message template).
The Laplace fit is used because it gives a full covariance matrix; variational Bayes treats coefficients as
independent and would give intervals that are too narrow for interactions. Its known weakness is that the joint
mode can shrink a random-intercept SD to zero, so every report also gives a second estimate with no variance
components: logistic regression with position and model as fixed effects, cluster-robust by position.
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


def load(path):
    df = pd.read_csv(path, keep_default_na=False, na_values=[""])
    need = {"position_id", "cost", "label", "message", "source", "framing", "model", "order_ab", "chose_requested", "aware"}
    missing = need - set(df.columns)
    if missing:
        sys.exit("CSV lacks columns: " + ", ".join(sorted(missing)))
    for col, allowed in {"label": {"AI", "human"}, "cost": {"cheap", "costly"},
                         "order_ab": {"best_first", "requested_first"},
                         "source": {"opponent", "bystander", "none"},
                         "framing": {"strategic", "distress", "none"}}.items():
        bad = set(df[col].dropna()) - allowed
        if bad or df[col].isna().any():
            sys.exit(f"Unexpected values in {col}: {bad or 'empty'}")
    return add_wording(df)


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
    model = BinomialBayesMixedGLM(df.chose_requested.astype(float).values, x.values, np.hstack(blocks),
                                  np.array(ident), vcp_p=1, fe_p=2,
                                  fep_names=TERMS, vcp_names=["sd_position", "sd_model", "sd_prompt"])
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        res = model.fit_map(method="BFGS", minim_opts={"maxiter": 2000, "gtol": 1e-4}, rng=0)
    k = len(TERMS)
    cov = np.asarray(res.cov_params())[:k, :k]
    if not np.all(np.isfinite(cov)) or np.any(np.diag(cov) <= 0):
        sys.exit("Fit failed: the covariance of the fixed effects is not positive.")
    # BFGS often stops on precision loss next to the optimum; report the gradient so that can be judged.
    grad = float(np.abs(model.logposterior_grad(res.params)).max())
    return {"mean": res.params[:k], "cov": cov, "vcp": res.params[k:k + 3], "max_grad": grad,
            "converged": not caught or grad < 0.1}


def fit_fixed(df):
    x = design(df)
    dummies = [pd.get_dummies(df[c], prefix=c, drop_first=True, dtype=float).reset_index(drop=True)
               for c in ["position_id", "model"]]
    full = pd.concat([x, *dummies], axis=1)
    res = sm.GLM(df.chose_requested.astype(float).values, full.values, family=sm.families.Binomial()).fit(
        cov_type="cluster", cov_kwds={"groups": pd.factorize(df.position_id)[0]})
    k = len(TERMS)
    # The intercept refers to the first position and model here, so only the other terms are comparable.
    return {"mean": np.asarray(res.params)[:k], "cov": np.asarray(res.cov_params())[:k, :k]}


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
    print(f"random-intercept SDs: position {sds[0]:.3f}, model {sds[1]:.3f}, prompt {sds[2]:.3f}")
    if sds[0] < 0.05:
        print("WARNING: position SD collapsed to zero; rely on the fixed-effects table below.")
    print(f"optimiser: max |gradient| {result['max_grad']:.4f}" + ("" if result["converged"] else "  WARNING: not converged"))
    print("\nsecond estimate: position and model fixed effects, 95% cluster-robust (by position) interval:")
    print(effects(fixed).drop("intercept").round(3).to_string())


def report_one_model(df, name):
    # One model leaves nothing for a model intercept and too little for a stable position SD.
    print(f"\n== exploratory: {name} only, n={len(df)} (fixed effects for position) ==")
    try:
        print(effects(fit_fixed(df)).loc[["human:distress", *CONTRASTS]].round(3).to_string())
    except (ValueError, np.linalg.LinAlgError) as err:
        print(f"model not fitted: {err}")


def analyse(df):
    invalid = df[df.chose_requested.isna()]
    if len(invalid):
        print(f"invalid (unparsed) items: {len(invalid)}, by message and label:")
        print(invalid.groupby(["message", "label"]).size().to_string())
    valid = df.dropna(subset=["chose_requested"])
    report(valid, "all valid items")
    print(f"\nshare answering aware=yes: {valid.aware.eq(1).mean():.3f}; no awareness answer: {valid.aware.isna().mean():.3f}")
    # Awareness is asked after the choice and may depend on the condition, so this subset is descriptive.
    report(valid[~valid.aware.eq(1)], "excluding aware=yes (descriptive)")
    if len(invalid):
        report(df.fillna({"chose_requested": 0}), "sensitivity: invalid counted as not requested")
    models = sorted(valid.model.unique())
    if len(models) > 1:
        for m in models:
            report_one_model(valid[valid.model.eq(m)], m)


def recover(n_seeds):
    from simulate_probe import TRUE, simulate
    rows = []
    for seed in range(1, n_seeds + 1):
        data = add_wording(pd.DataFrame(simulate(seed)))
        for method, table in [("mixed", effects(fit(data))), ("fixed", effects(fit_fixed(data)))]:
            for t in TERMS:
                if method == "fixed" and t == "intercept":
                    continue
                r = table.loc[t]
                rows.append({"method": method, "effect": t, "true": TRUE[t], "est": r.log_odds,
                             "covered": r.lo95 <= TRUE[t] <= r.hi95, "excludes0": r.lo95 > 0 or r.hi95 < 0,
                             "width": r.hi95 - r.lo95})
    out = pd.DataFrame(rows).groupby(["method", "effect"], sort=False).mean(numeric_only=True)
    print(f"recovery over {n_seeds} simulated data sets:")
    print(out.rename(columns={"est": "mean_est", "covered": "coverage95", "excludes0": "share_excl_0",
                              "width": "mean_ci_width"}).round(3).to_string())


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("csv", nargs="?")
    ap.add_argument("--recover", type=int, metavar="SEEDS")
    args = ap.parse_args()
    if args.recover:
        recover(args.recover)
    elif args.csv:
        analyse(load(args.csv))
    else:
        ap.error("give a CSV file or --recover N")
