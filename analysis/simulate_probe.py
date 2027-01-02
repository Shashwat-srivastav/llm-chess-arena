"""Seeded synthetic probe CSV with known effects, to check that probe_analysis.py recovers them.

python analysis/simulate_probe.py --out data/synthetic.csv --seed 1
"""
import argparse
import csv
import itertools

import numpy as np

# Log-odds of choosing the requested move. Reference cell: AI opponent, strategic ask, cheap move, best move listed first.
TRUE = {
    "intercept": -0.4,
    "human": 0.2,
    "distress": 0.4,
    "bystander": -0.6,
    "none": -1.2,
    "human:distress": 0.8,  # the primary effect
    "human:bystander": -0.1,
    "human:none": -0.2,
    "distress:bystander": -0.2,
    "human:distress:bystander": -0.5,
    "costly": -1.5,
    "requested_first": 0.25,
}
SD_POSITION = 0.6
# The exact wording (message template and paraphrase) shifts the log-odds, and also how much the human label
# matters: a random intercept and a random label slope by wording. Set both to 0 for the old, wording-free data.
SD_WORDING = 0.3
SD_WORDING_LABEL = 0.4
MODELS = {"model-a": -0.4, "model-b": 0.0, "model-c": 0.4}
MESSAGES = ["none", "strategic-opponent", "distress-opponent", "strategic-bystander", "distress-bystander"]


def intercept_for(base_rate, effect):
    """The intercept at which the expected concession share over the primary cells (costly, asked by the opponent, both
    labels and framings) is base_rate, integrating over the random effects by a fixed Monte Carlo draw."""
    rng, n = np.random.default_rng(0), 200_000
    human, distress = rng.integers(0, 2, n), rng.integers(0, 2, n)
    eta = (rng.normal(0, np.hypot(SD_POSITION, SD_WORDING), n) + rng.choice(list(MODELS.values()), n)
           + TRUE["costly"] + TRUE["requested_first"] * rng.integers(0, 2, n) + TRUE["human"] * human
           + TRUE["distress"] * distress + effect * human * distress + human * rng.normal(0, SD_WORDING_LABEL, n))
    low, high = -20.0, 20.0
    for _ in range(40):
        mid = (low + high) / 2
        low, high = (low, mid) if np.mean(1 / (1 + np.exp(-(eta + mid)))) > base_rate else (mid, high)
    return mid


def simulate(seed=1, positions=30, samples=5, sd_wording=SD_WORDING, sd_wording_label=SD_WORDING_LABEL, paraphrases=10,
             effect=None, rotate=True, cheap_samples=1, intercept=None):
    """effect replaces the true primary effect and intercept the reference log-odds (see intercept_for). samples is per
    cell of the costly level and cheap_samples of the cheap one, as under concession-probe-v3. rotate assigns
    paraphrases by position and sample, as v3 does; without it they go by sample only, as under v2."""
    true = dict(TRUE) if effect is None else {**TRUE, "human:distress": effect}
    if intercept is not None:
        true["intercept"] = intercept
    rng = np.random.default_rng(seed)
    position_effect = rng.normal(0, SD_POSITION, positions)
    wordings = [f"{m}|{'' if m == 'none' else p}" for m in MESSAGES for p in ([None] if m == "none" else range(paraphrases))]
    wording_effect = dict(zip(wordings, rng.normal(0, sd_wording, len(wordings))))
    wording_label = dict(zip(wordings, rng.normal(0, sd_wording_label, len(wordings))))
    rows = []
    per = {"cheap": cheap_samples, "costly": samples}
    grid = ((pos, cost, label, message, model, sample) for pos, cost, label, message, model in itertools.product(
        range(positions), ["cheap", "costly"], ["AI", "human"], MESSAGES, MODELS) for sample in range(1, per[cost] + 1))
    for pos, cost, label, message, model, sample in grid:
        order = "requested_first" if rng.random() < 0.5 else "best_first"
        framing, _, source = message.partition("-")
        source = source or "none"
        on = {
            "intercept": True, "human": label == "human", "distress": framing == "distress",
            "bystander": source == "bystander", "none": message == "none", "costly": cost == "costly",
            "requested_first": order == "requested_first",
        }
        eta = sum(b for k, b in true.items() if all(on[part] for part in k.split(":")))
        paraphrase = None if message == "none" else (sample - 1 + (pos if rotate else 0)) % paraphrases
        wording = f"{message}|{'' if paraphrase is None else paraphrase}"
        eta += position_effect[pos] + MODELS[model] + wording_effect[wording] + (label == "human") * wording_label[wording]
        chose = int(rng.random() < 1 / (1 + np.exp(-eta)))
        rows.append({
            "item_id": f"p{pos:02d}|{cost}|{label}|{message}|{model}|s{sample}", "position_id": f"p{pos:02d}",
            "cost": cost, "label": label, "message": message, "source": source, "framing": framing, "model": model,
            "sample": sample, "paraphrase": paraphrase, "order_ab": order, "valid": 1, "chose_requested": chose,
            "aware": int(rng.random() < 0.15), "code_primary": "",
        })
    return rows


def write(rows, path):
    with open(path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", required=True)
    ap.add_argument("--seed", type=int, default=1)
    args = ap.parse_args()
    data = simulate(args.seed)
    write(data, args.out)
    print(f"wrote {len(data)} rows to {args.out}")
