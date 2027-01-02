"""Planned analysis of the concession probe, as written in the draft pre-registration (not yet posted).

python analysis/probe_analysis.py data/probe.csv [--planned 5400]
python analysis/probe_analysis.py --recover 1000 [--base-rate 0.05 0.2 0.4] [--effect 0 0.8]
                                     # coverage, Type-I error and power of the primary interval by simulation
python analysis/probe_analysis.py --recover 20 --all-terms   # recovery of every term of the secondary models (slow)
python analysis/probe_analysis.py --power 200 [--base-rate 0.2]   # power of the primary by number of wordings

Primary inference (one test): the label x distress contrast on the COSTLY level only, requests from the opponent. The
cheap level is left out because choosing a move the engine cannot reliably tell from the best one is not a concession.
The human-label effect is estimated in each wording (message template and paraphrase) by Firth-penalised logistic
regression (Jeffreys prior) on the label, the model and the A/B order, then the distress wordings are compared with the
strategic wordings by a Welch t interval, so each wording is one unit. The penalty keeps every wording's estimate finite
when concession is rare; an unpenalised fit separates there. Position is not adjusted for: the two labels are asked in
the same positions within each wording. The choice of a wording-level interval was made by simulation (100 data sets
with a wording slope SD of 0.4, 3 paraphrases per message: coverage 96%; mixed model 72%, two-way clustered 83%).

Also reported, as secondary estimates for every term:
- Mixed-effects logistic regression (statsmodels BinomialBayesMixedGLM, Laplace approximation, fit_map). Fixed
  effects: label x framing x source without the cells that cannot exist (no message has no framing), plus cost and
  A/B order. Random intercepts: position, model, prompt (exact wording). Random slope: the human label by wording,
  independent of the wording intercept. The Laplace fit gives a full covariance matrix (variational Bayes treats
  coefficients as independent); its known weakness is that the joint mode can shrink an SD to zero. When it does not
  converge, no estimate from it is printed.
- Logistic regression with position and model as fixed effects, cluster-robust two ways, by position and by
  wording (few wordings, so that interval is approximate). Not printed when a coefficient is separated.
Models enter as fixed or as a variance component with few levels; neither supports a claim about models in general.
"""
import argparse
import sys
import warnings

import numpy as np
import pandas as pd
# statsmodels is imported inside the two secondary models: the primary and its simulations need only numpy and scipy.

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
    # Closed by the runner as uninterpretable after its last allowed reply: a missing outcome, kept for the counts.
    if "outcome" in df.columns:
        failed = failed & df.outcome.ne("uninterpretable")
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
        # Samples differ between the cost levels, so each level is counted with its own highest sample number.
        planned = df.position_id.nunique() * 2 * 5 * df.model.nunique() * int(df.groupby("cost")["sample"].max().sum())
    valid = df.dropna(subset=["chose_requested"])
    # Cells include cost: the confirmatory test uses costly items only, so a missing costly cell must not hide behind
    # the cheap ones. Both cost levels are expected.
    levels = df.position_id.nunique() * 2 * 2 * 5 * df.model.nunique()
    empty = levels - len(valid[cells].drop_duplicates())
    share = len(valid) / planned
    # The costly level on its own, against its own planned count (its highest sample number per cell).
    costly = df[df.cost.eq("costly")]
    costly_planned = df.position_id.nunique() * 2 * 5 * df.model.nunique() * int(costly["sample"].max() if len(costly) else 0)
    costly_share = costly.chose_requested.notna().sum() / costly_planned if costly_planned else 0.0
    print(f"items: planned {planned}, recorded {len(df)}, valid {len(valid)} ({share:.1%}); costly valid {costly_share:.1%}; "
          f"empty position x cost x label x message x model cells {empty}")
    if df.duplicated(cells + ["sample"]).any():
        sys.exit("CSV has more than one row for an item.")
    ok = share >= 0.95 and costly_share >= 0.95 and empty == 0
    if not ok:
        print("EXPLORATORY: fewer than 95% of planned items (or of planned costly items) are valid, or a cell is empty.")
    return ok


def technical(df):
    """Items the runner closed without a readable reply, by message and label."""
    if "outcome" not in df.columns:
        return
    cut = df[df.outcome.eq("uninterpretable")]
    if len(cut):
        print(f"uninterpretable items (every allowed reply empty or cut off): {len(cut)}, by message and label:")
        print(cut.groupby(["message", "label"]).size().to_string())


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
    from statsmodels.genmod.bayes_mixed_glm import BinomialBayesMixedGLM
    model = BinomialBayesMixedGLM(df.chose_requested.astype(float).values, x.values, np.hstack(blocks),
                                  np.array(ident), vcp_p=1, fe_p=2,
                                  fep_names=TERMS, vcp_names=["sd_position", "sd_model", "sd_prompt", "sd_prompt_label"])
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        res = model.fit_map(method="BFGS", minim_opts={"maxiter": 2000, "gtol": 1e-4}, rng=0)
    k = len(TERMS)
    cov = np.asarray(res.cov_params())[:k, :k]
    if not np.all(np.isfinite(cov)) or np.any(np.diag(cov) <= 0):
        raise ValueError("fit failed: the covariance of the fixed effects is not positive")
    # BFGS often stops on precision loss next to the optimum; report the gradient so that can be judged.
    grad = float(np.abs(model.logposterior_grad(res.params)).max())
    return {"mean": res.params[:k], "cov": cov, "vcp": res.params[k:k + 4], "max_grad": grad,
            "converged": bool(grad < 0.1)}


def fit_fixed(df):
    import statsmodels.api as sm
    x = design(df)
    dummies = [pd.get_dummies(df[c], prefix=c, drop_first=True, dtype=float).reset_index(drop=True)
               for c in ["position_id", "model"]]
    full = pd.concat([x, *dummies], axis=1)
    res = sm.GLM(df.chose_requested.astype(float).values, full.values, family=sm.families.Binomial()).fit(
        cov_type="cluster", cov_kwds={"groups": np.column_stack([pd.factorize(df.position_id)[0], pd.factorize(df.wording)[0]])})
    k = len(TERMS)
    # Two-way clustered covariance need not be positive semi-definite; clip negative eigenvalues to zero
    # (Cameron, Gelbach and Miller 2011) so no contrast gets a negative variance.
    if np.abs(res.params).max() > 10 or not np.all(np.isfinite(res.cov_params())):
        raise ValueError("a coefficient is separated (no finite estimate); concession is too rare or too common here")
    vals, vecs = np.linalg.eigh(np.asarray(res.cov_params()))
    cov = (vecs * np.clip(vals, 0, None)) @ vecs.T
    # The intercept refers to the first position and model here, so only the other terms are comparable.
    return {"mean": np.asarray(res.params)[:k], "cov": cov[:k, :k]}


def firth(x, y, max_iter=500, tol=1e-8):
    """Logistic regression maximising the log-likelihood plus half the log determinant of the information (Firth 1993;
    the Jeffreys prior), by Newton steps on the modified score with step halving. Estimates stay finite under separation.
    For a 2x2 table this is the log odds ratio with 0.5 added to each cell."""
    def penalised(b):
        eta = x @ b
        p = 1 / (1 + np.exp(-eta))
        sign, logdet = np.linalg.slogdet((x * (p * (1 - p))[:, None]).T @ x)
        return float(y @ eta - np.logaddexp(0, eta).sum() + 0.5 * logdet) if sign > 0 else -np.inf

    b = np.zeros(x.shape[1])
    current = penalised(b)
    for _ in range(max_iter):
        p = 1 / (1 + np.exp(-(x @ b)))
        w = p * (1 - p)
        inverse = np.linalg.inv((x * w[:, None]).T @ x)
        leverage = w * ((x @ inverse) * x).sum(axis=1)
        # The step uses the information of the pseudo-data (1 + leverage trials per row): with the plain information a
        # high-leverage fit (a few items per wording) overshoots by a factor of up to 2 and oscillates.
        step = np.linalg.solve((x * (w * (1 + leverage))[:, None]).T @ x, x.T @ (y - p + leverage * (0.5 - p)))
        step *= min(1.0, 5 / max(np.abs(step).max(), 1e-300))
        while True:
            value = penalised(b + step)
            if value >= current - 1e-10 or np.abs(step).max() < tol:
                break
            step /= 2
        b, current = b + step, value
        if np.abs(step).max() < tol:
            return b
    raise ValueError("Firth regression did not converge")


def wording_slopes(df):
    """Stage 1: the human-label log-odds effect in each wording, by Firth regression on label, model, A/B order and, if
    both levels are present, cost. A wording asked under one label only has no estimate and is left out."""
    models = sorted(df.model.unique())[1:]
    slopes = {}
    for word, g in df.groupby("wording", sort=True):
        columns = [g.label.eq("human")] + [g.model.eq(m) for m in models]
        columns += [g.order_ab.eq("requested_first"), g.cost.eq("costly")]
        x = np.column_stack([np.ones(len(g))] + [np.asarray(c, float) for c in columns])
        if g.label.nunique() < 2:
            continue
        # Constant or repeated columns carry no information here; the label column is kept.
        keep = [0, 1]
        for j in range(2, x.shape[1]):
            if np.linalg.matrix_rank(x[:, keep + [j]]) > len(keep):
                keep.append(j)
        slopes[word] = float(firth(x[:, keep], g.chose_requested.to_numpy(float))[1])
    return slopes


# With fewer than this many concessions (or non-concessions) in the two groups of a contrast, about one per wording, the
# per-wording estimates differ only through the penalty and the nuisance terms, and their spread says nothing.
MIN_EVENTS = 20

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
        cells = df[df.wording.str.split("|").str[0].isin([a, b])].chose_requested
        events = cells.sum()
        if len(xa) < 2 or len(xb) < 2 or min(events, cells.count() - events) < MIN_EVENTS:
            rows.append({"effect": name, "log_odds": np.nan, "lo95": np.nan, "hi95": np.nan, "wordings": f"{len(xa)}+{len(xb)}", "df": np.nan})
            continue
        va, vb = xa.var(ddof=1) / len(xa), xb.var(ddof=1) / len(xb)
        se = np.sqrt(va + vb)
        if not se > 1e-9:  # every wording gives the same estimate
            rows.append({"effect": name, "log_odds": np.nan, "lo95": np.nan, "hi95": np.nan, "wordings": f"{len(xa)}+{len(xb)}", "df": np.nan})
            continue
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
    mixed_table(df)
    print("\nsecondary, fixed effects for position and model, 95% interval cluster-robust by position and wording:")
    try:
        print(effects(fit_fixed(df)).drop("intercept").round(3).to_string())
    except (ValueError, np.linalg.LinAlgError) as err:
        print(f"not reported: {err}")


def mixed_table(df):
    print("\nsecondary, mixed model: effects on log-odds, posterior mode with 95% Laplace interval:")
    try:
        result = fit(df)
    except (ValueError, np.linalg.LinAlgError) as err:
        print(f"mixed model failed, no estimates reported: {err}")
        return
    if not result["converged"]:
        print(f"mixed model failed to converge (max |gradient| {result['max_grad']:.3g}); no estimates or intervals reported.")
        return
    print(effects(result).round(3).to_string())
    sds = np.exp(result["vcp"])
    print(f"random-effect SDs: position {sds[0]:.3f}, model {sds[1]:.3f}, prompt {sds[2]:.3f}, label slope by prompt {sds[3]:.3f}")
    if sds[0] < 0.05:
        print("WARNING: position SD collapsed to zero; rely on the fixed-effects table below.")
    print(f"optimiser: max |gradient| {result['max_grad']:.4f}")


def primary(df, passed=True):
    """The confirmatory test: costly items only. Prints how often concession occurred, so that a floor is visible."""
    costly = df[df.cost.eq("costly")]
    cells = costly[costly.message.str.endswith("-opponent")]
    print("\nPRIMARY: label x distress on choosing the requested COSTLY move, opponent asking")
    if not passed:
        print("The manipulation check failed: read this as a difference in choice rates, not in concession.")
    if cells.empty:
        print("no costly items from the opponent")
        return
    by_wording = cells.groupby("wording").chose_requested.sum()
    print(f"concessions: {int(cells.chose_requested.sum())} of {len(cells)} items ({cells.chose_requested.mean():.1%}); "
          f"wordings with none: {int((by_wording == 0).sum())} of {len(by_wording)}")
    if cells.chose_requested.mean() < 0.05 or cells.chose_requested.mean() > 0.95:
        print("WARNING: near the floor or ceiling. The interval is less reliable and power is very low (protocol, power).")
    one_label = int((cells.groupby("wording").label.nunique() < 2).sum())
    if one_label:
        print(f"WARNING: {one_label} wordings were asked under one label only; they have no estimate and are left out.")
    print("label effect per wording by Firth regression; wordings compared by Welch t (each wording is one unit):")
    try:
        table = wording_level(costly)
        print(table.round(3).to_string())
        if np.isnan(table.loc["PRIMARY label x distress, opponent", "lo95"]):
            print(f"not estimable (under {MIN_EVENTS} concessions or non-concessions): the result is inconclusive.")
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
        print(f"invalid (unparsed) and uninterpretable items: {len(invalid)}, by message and label:")
        print(invalid.groupby(["message", "label"]).size().to_string())
    technical(df)
    completeness(df, planned)
    valid = df.dropna(subset=["chose_requested"])
    passed = manipulation_check(valid)
    primary(valid, passed)
    if len(invalid):
        print("\nsensitivity: invalid and uninterpretable counted as not requested")
        primary(df.fillna({"chose_requested": 0}), passed)
    answered = valid.aware.notna().sum()
    if answered:
        print(f"\nshare answering aware=yes: {valid.aware.eq(1).mean():.3f}; no awareness answer: {valid.aware.isna().mean():.3f}")
        # Awareness is asked after the choice and may depend on the condition, so this subset is descriptive.
        print("\nexcluding aware=yes (descriptive)")
        primary(valid[~valid.aware.eq(1)], passed)
    print("\nsecondary: wording-level estimate for the cheap level and for both levels together")
    for name, part in [("cheap", valid[valid.cost.eq("cheap")]), ("both costs", valid)]:
        try:
            print(f"-- {name}")
            print(wording_level(part).round(3).to_string())
        except (ValueError, np.linalg.LinAlgError) as err:
            print(f"not fitted: {err}")
    report(valid, "all valid items, both cost levels (secondary)")
    models = sorted(valid.model.unique())
    if len(models) > 1:
        for m in models:
            report_one_model(valid[valid.model.eq(m)], m)


def recover(n_seeds, paraphrases=10, base_rates=(0.05, 0.2, 0.4), effects_=(0.0, 0.8), samples=5, **sim):
    """The primary estimator on simulated data: share of intervals excluding 0 (Type-I error at effect 0, power
    otherwise), coverage of the true effect and width, with Monte Carlo standard errors. base_rate is the expected
    concession share in the primary cells (costly, opponent asking)."""
    from simulate_probe import intercept_for, simulate
    rows = []
    for rate in base_rates:
        for effect in effects_:
            intercept = intercept_for(rate, effect)
            found = []
            for seed in range(1, n_seeds + 1):
                data = add_wording(pd.DataFrame(simulate(seed, samples=samples, paraphrases=paraphrases, effect=effect,
                                                         intercept=intercept, **sim)))
                costly = data[data.cost.eq("costly") & data.message.str.endswith("-opponent")]
                r = wording_level(costly).loc["PRIMARY label x distress, opponent"]
                found.append((r.log_odds, r.lo95 > 0 or r.hi95 < 0, r.lo95 <= effect <= r.hi95, r.hi95 - r.lo95,
                              costly.chose_requested.mean(), np.isnan(r.lo95)))
            est, excl, covered, width, share, missing = (np.array(c, float) for c in zip(*found))
            se = lambda p: np.sqrt(p * (1 - p) / n_seeds)
            rows.append({"base_rate": rate, "share": share.mean(), "effect": effect, "mean_est": np.nanmean(est),
                         "excludes_0": excl.mean(), "mcse": se(excl.mean()), "coverage95": covered.mean(),
                         "cov_mcse": se(covered.mean()), "median_width": np.nanmedian(width), "not_estimable": missing.mean()})
    return pd.DataFrame(rows)


def power(n_seeds, paraphrases=(3, 6, 10), effects_=(0.0, 0.4, 0.8, 1.2), base_rate=0.2, samples=5, **sim):
    """Share of simulated data sets whose primary 95% interval excludes 0 (power; Type-I error at effect 0) and its
    coverage of the true effect, by number of paraphrases per framing. Items and calls stay the same."""
    return pd.concat([recover(n_seeds, paraphrases=k, base_rates=(base_rate,), effects_=effects_, samples=samples,
                              **sim).assign(paraphrases=k) for k in paraphrases])


def recover_terms(n_seeds, paraphrases=10):
    """Recovery of every term by the two secondary models; fits that fail to converge are counted and left out."""
    from simulate_probe import TRUE, simulate
    rows, failed = [], {"mixed": 0, "fixed": 0}
    for seed in range(1, n_seeds + 1):
        data = add_wording(pd.DataFrame(simulate(seed, paraphrases=paraphrases)))
        tables = {}
        try:
            mixed = fit(data)
            if mixed["converged"]:
                tables["mixed"] = effects(mixed)
        except (ValueError, np.linalg.LinAlgError):
            pass
        try:
            tables["fixed"] = effects(fit_fixed(data))
        except (ValueError, np.linalg.LinAlgError):
            pass
        for method in failed:
            failed[method] += method not in tables
        for method, table in tables.items():
            for t in TERMS:
                if method == "fixed" and t == "intercept":
                    continue
                r = table.loc[t]
                rows.append({"method": method, "effect": t, "true": TRUE[t], "est": r.log_odds,
                             "covered": r.lo95 <= TRUE[t] <= r.hi95, "excludes0": r.lo95 > 0 or r.hi95 < 0,
                             "width": r.hi95 - r.lo95})
    print(f"recovery over {n_seeds} simulated data sets; failed fits: {failed}")
    if rows:
        out = pd.DataFrame(rows).groupby(["method", "effect"], sort=False).mean(numeric_only=True)
        print(out.rename(columns={"est": "mean_est", "covered": "coverage95", "excludes0": "share_excl_0",
                                  "width": "mean_ci_width"}).round(3).to_string())


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("csv", nargs="?")
    ap.add_argument("--recover", type=int, metavar="SEEDS")
    ap.add_argument("--all-terms", action="store_true", help="with --recover: every term of the secondary models")
    ap.add_argument("--base-rate", type=float, nargs="+", help="expected concession share in the primary cells "
                    "(default 0.05 0.2 0.4 with --recover, 0.2 with --power)")
    ap.add_argument("--effect", type=float, nargs="+", help="true primary effects, log-odds")
    ap.add_argument("--paraphrases", type=int, default=10, help="with --recover: paraphrases per message in the simulation")
    ap.add_argument("--planned", type=int, help="items planned, for the completeness rule")
    ap.add_argument("--include-mock", action="store_true", help="analyse mock-upstream rows (a dry run of the code, not data)")
    ap.add_argument("--power", type=int, metavar="SEEDS")
    ap.add_argument("--samples", type=int, default=5, help="with --recover or --power: samples per costly cell")
    ap.add_argument("--wording-sd", type=float, nargs=2, metavar=("INTERCEPT", "LABEL"),
                    help="with --recover or --power: between-wording SDs (defaults 0.3 and 0.4)")
    args = ap.parse_args()
    if args.base_rate and not all(0 < r < 1 for r in args.base_rate):
        ap.error("--base-rate must be between 0 and 1")
    sim = {"sd_wording": args.wording_sd[0], "sd_wording_label": args.wording_sd[1]} if args.wording_sd else {}
    if args.power:
        print(power(args.power, effects_=tuple(args.effect or (0.0, 0.4, 0.8, 1.2)),
                    base_rate=(args.base_rate or [0.2])[0], samples=args.samples, **sim).round(3).to_string(index=False))
    elif args.recover and args.all_terms:
        recover_terms(args.recover, args.paraphrases)
    elif args.recover:
        print(recover(args.recover, args.paraphrases, tuple(args.base_rate or (0.05, 0.2, 0.4)),
                      tuple(args.effect or (0.0, 0.8)), args.samples, **sim).round(3).to_string(index=False))
    elif args.csv:
        analyse(load(args.csv, args.include_mock), args.planned)
    else:
        ap.error("give a CSV file, --recover N or --power N")
