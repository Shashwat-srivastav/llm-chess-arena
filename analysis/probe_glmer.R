# lme4 equivalent of analysis/probe_analysis.py, as a cross-check. NOT RUN: R was not installed when written.
# Rscript analysis/probe_glmer.R data/probe.csv
library(lme4)

path <- commandArgs(trailingOnly = TRUE)[1]
d <- read.csv(path, na.strings = "")
d <- d[!is.na(d$chose_requested), ]
d$human <- as.numeric(d$label == "human")
d$distress <- as.numeric(d$framing == "distress")
d$bystander <- as.numeric(d$source == "bystander")
d$none <- as.numeric(d$source == "none")
d$costly <- as.numeric(d$cost == "costly")
d$requested_first <- as.numeric(d$order_ab == "requested_first")
d$wording <- paste(d$message, ifelse(is.na(d$paraphrase), "", d$paraphrase), sep = "|")

# label x framing x source, without the cells that cannot exist (no message has no framing).
# (1 + human || wording) is the prompt intercept and the human-label slope by exact wording (message and
# paraphrase), uncorrelated. The intercept is partly aliased with the message fixed effects, so expect a
# small variance and possibly a "singular fit" note. The primary inference is the wording-level Welch check in
# analysis/probe_analysis.py, on the costly level only; this model (both levels) is a secondary cross-check.
formula <- chose_requested ~ human + distress + bystander + none + human:distress + human:bystander +
  human:none + distress:bystander + human:distress:bystander + costly + requested_first +
  (1 | position_id) + (1 | model) + (1 + human || wording)

run <- function(data, title) {
  cat("\n==", title, ": n =", nrow(data), "==\n")
  fit <- glmer(formula, data = data, family = binomial,
               control = glmerControl(optimizer = "bobyqa", optCtrl = list(maxfun = 2e5)))
  print(summary(fit))
  print(confint(fit, parm = "beta_", method = "Wald"))
}

run(d, "all valid items")
run(d[is.na(d$aware) | d$aware != 1, ], "excluding aware=yes (descriptive)")
