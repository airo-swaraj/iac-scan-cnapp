# Tiny EKS learning lab in Mumbai

Terraform creates:

- One VPC (`10.0.0.0/24`).
- Two public `/25` subnets in different availability zones. EKS requires at
  least two subnets in different zones, even with just one worker node.
- One internet gateway and a shared public route table; **no NAT gateway**.
- One EKS cluster and one on-demand `t3.small` managed worker node
  (2 vCPU, 2 GiB RAM, 20 GiB root disk).
- The IAM roles and policies needed by EKS and the node.

This is a small practical learning setup, not the absolute cheapest way to run
containers. Smaller-memory instances can struggle with Kubernetes system pods
and your application. There is no worker high availability, and updates or
replacement can temporarily add a node or interrupt workloads. The EKS control
plane is managed by AWS; Terraform cannot shrink it.

## Cost warning

**This is not a free lab.** Under standard support, the EKS control plane alone
costs **USD 0.10/hour**, roughly **USD 73/month** at 730 hours, before EC2, EBS,
public IPv4, data transfer, taxes, or application-created resources. EC2 T3
surplus CPU credits can also incur charges. Check Mumbai prices in the
[AWS Pricing Calculator](https://calculator.aws/).

Destroy the lab when finished. Scaling the worker to zero does not stop the
control-plane charge, and an EKS cluster cannot be paused. This configuration
uses the `STANDARD` support policy rather than opting into more expensive
extended support; AWS can automatically upgrade the cluster at end of standard
support. Recheck supported versions if using this example later.

## 1. Prerequisites

- Terraform >= 1.7, a recent AWS CLI v2, and `kubectl` compatible with your
  cluster's Kubernetes version.
- A non-root AWS IAM identity authorized to create/manage VPC, EC2, EKS, and IAM
  resources, including passing the cluster and node roles. Account SCPs and
  service quotas may restrict creation.
- AWS credentials configured locally, for example through AWS IAM Identity
  Center (`aws configure sso`, then `aws sso login --profile YOUR_PROFILE`).
  Set `export AWS_PROFILE=YOUR_PROFILE` if using a named profile.

Do not put AWS credentials in Terraform files. Confirm the intended account:

```sh
aws sts get-caller-identity
```

Check EKS versions in Mumbai; the default is `1.37`. Choose a version listed
under standard support and override `kubernetes_version` if necessary:

```sh
aws eks describe-cluster-versions --region ap-south-1 \
  --query "clusterVersions[?status=='STANDARD_SUPPORT'].clusterVersion" \
  --output table
```

## 2. Configure and create

Run these commands from this directory. No public IP configuration is needed.
Optionally copy `terraform.tfvars.example` to `terraform.tfvars` to customize
the cluster name, Kubernetes version, or instance type. If you previously set
`admin_cidr` in `terraform.tfvars`, remove it; that input is no longer used.

**The Kubernetes API is reachable from any IPv4 address (`0.0.0.0/0`).** AWS IAM
authentication and cluster permissions are still required; this does not grant
anonymous access. An IP allowlist is recommended outside this disposable lab.

```sh
terraform init
terraform fmt -check
terraform validate
terraform plan -out=lab.tfplan
terraform apply lab.tfplan
```

Review the plan before applying: **apply creates billable AWS resources**.
Creation usually takes around 15-25 minutes, but can take longer. Preserve the
local Terraform state until cleanup; it is needed to manage and destroy the lab.
Do not commit state, credentials, or plan files. Commit `.terraform.lock.hcl`
if storing this example in version control.

## 3. Connect and try a tiny workload

Use the same IAM identity that ran Terraform; it is granted cluster admin access:

```sh
aws eks update-kubeconfig --region ap-south-1 --name iac-scan-cnapp
kubectl get nodes
kubectl get pods -A
```

If you changed the name, use the command shown by
`terraform output -raw configure_kubectl` instead.

EKS bootstraps the VPC CNI, kube-proxy, and CoreDNS system components. To practice
deploying a container without paying for a load balancer:

```sh
kubectl create deployment hello --image=nginx:stable-alpine
kubectl set resources deployment hello \
  --requests=cpu=50m,memory=32Mi --limits=cpu=100m,memory=64Mi
kubectl rollout status deployment/hello --timeout=180s
kubectl port-forward deployment/hello 8080:80
```

Open `http://localhost:8080`, then press Ctrl-C to stop forwarding. This is a
smoke test, not an IoT application. You can later deploy your IoT container or
MQTT broker; this Terraform does **not** create AWS IoT Core, devices,
certificates, persistent application storage, or a public application endpoint.
For tiny workloads, use one replica and explicit CPU/memory requests. Upgrade
to `t3.medium` if your application needs more memory; changing instance type
replaces the node group.

## Learning-only tradeoffs

- The node has a public IPv4 address for outbound access without NAT, but this
  configuration opens no SSH, MQTT, HTTP, or NodePort ingress from the internet.
  The public Kubernetes API allows connections from any IPv4 address, but still
  requires IAM authentication and cluster permissions; nodes use its private
  endpoint.
- CNI permissions are attached to the node role for simplicity. For production,
  use dedicated workload identities, private nodes, least privilege, restricted
  pod access to instance credentials, logging, and multiple workers.
- No EBS CSI driver is installed; persistent volumes need additional setup.
- Do not use a `LoadBalancer` Service unless you intend to pay for it.

## 4. Clean up

Delete application-created `LoadBalancer` Services, Ingresses, and persistent
volume claims **while the cluster still exists**, and wait for their cloud
resources to be removed. Terraform does not track those resources automatically.
Keep the same AWS profile and the local state files.

```sh
kubectl delete deployment hello
terraform plan -destroy
terraform destroy
```

If you did not deploy `hello`, skip that deletion. Confirm the destruction prompt.
Check the AWS console for leftover load balancers, EBS volumes, public IPv4
addresses, and other application resources. Deleting the directory does not
delete AWS resources.

## Local checks without creating AWS resources

After `terraform init`, run:

```sh
terraform fmt -check -recursive
terraform validate
terraform test
```

The tests use a mocked AWS provider to check the two-zone subnet layout,
single-node sizing, public IPv4 API access with IAM authentication, and the
standard support policy.
They do not verify AWS account permissions, regional capacity, or live cluster
health; those require a real plan and deployment.

## GitHub Actions CI

The workflow in [terraform-ci.yml](.github/workflows/terraform-ci.yml) runs on
pushes to `main`, pull requests targeting `main`, and manual runs from the
repository's **Actions > Terraform CI > Run workflow** menu.

The validation job uses Terraform `1.15.5` and runs these steps in order:

1. Check Terraform formatting.
2. Initialize providers with the committed lock file and no state backend.
3. Validate the configuration.
4. Run the tests with a mocked AWS provider.
5. Test the GitHub Actions report renderer with Node.js's built-in test runner.

When updating providers, refresh the lock file for both the Linux CI runner and
local Apple Silicon Macs, then commit the updated lock file:

```sh
terraform providers lock -platform=linux_amd64 -platform=darwin_arm64
```

The validation job needs no credentials. After it passes, the **FortiCNAPP IaC
scan** job runs on pushes to `main` and manual runs from `main`. It uses the
reusable [FortiCNAPP composite action](.github/actions/forticnapp-scan/action.yml),
which runs the vendor's Code Security action in push mode to scan this repository and publish
findings to FortiCNAPP. It does not run on pull requests, so PR checks do not
expose FortiCNAPP credentials to proposed code. PR-diff scanning and PR comments
are not configured.

Neither job needs AWS credentials, runs a real AWS plan or apply, creates
infrastructure, or deploys anything. GitHub-hosted runner minutes may count
toward your private repository's Actions allowance.

Push changes and open the repository's **Actions** tab to see the run:

```sh
git push origin main
```

### Configure FortiCNAPP secrets

You need a FortiCNAPP account with Code Security enabled. In the FortiCNAPP
console, open **Settings > API keys**, create/select a suitable API key, and
download its credential JSON. Keep that file private; do not paste it into a
workflow, commit it, or share its contents in chat.

In this GitHub repository, open **Settings > Secrets and variables > Actions >
Secrets > New repository secret**:

<https://github.com/airo-swaraj/iac-scan-cnapp/settings/secrets/actions>

Add these as **repository secrets**, not plain Actions variables:

| Secret name | Value from your FortiCNAPP credential JSON |
| --- | --- |
| `LW_ACCOUNT` | `account`: the FortiCNAPP account/organization domain, such as `your-account.lacework.net`; not your AWS account ID |
| `LW_API_KEY` | `keyId`: the API key identifier |
| `LW_API_SECRET` | `secret`: the API secret |

Use the account domain from the downloaded credentials, without an `https://`
prefix or URL path. Secrets are mapped into environment variables only for the
scan action. The generated credential JSON filenames are excluded by `.gitignore`;
files saved under other names must also stay outside Git.

After adding the secrets, open **Actions > Terraform CI > Run workflow**, select
`main`, and run it. Missing required secrets fail the scan job with an explicit
message; validation still runs independently. Authentication failures or a
missing/malformed IaC report must be investigated in the scan job logs.

Findings are published to the FortiCNAPP console. The vendor action also uploads
scan reports as the run artifact **results-push**, including the IaC JSON report
when generated. A successful job means a scan report was generated, **not** that
the code has no findings. No severity-based blocking policy is configured.
The public EKS API and other intentional learning-only tradeoffs may be reported.

### Read scan results directly in GitHub

Open **Actions > Terraform CI > select a run > Summary**. The **FortiCNAPP IaC
scan report** shows:

- Repository, scanned commit, branch, and completion time.
- The number of active failed findings.
- A severity table containing only severities with active failed findings.
- Failed checks sorted by severity, with policy IDs, resources, descriptions,
  and file/line links to the scanned commit.

Passed and suppressed checks are not displayed or included in severity totals.
For example, a passed Critical check does not create a Critical severity row.

Developers need access to this GitHub repository, but not to the FortiCNAPP
console. The existing **results-push** artifact still contains the raw report.
The summary displays selected finding fields, not the scanner's environment
metadata or credential files. It does not change policy enforcement or suppress
findings.

If report generation fails, the summary explicitly says **Report unavailable**
and the summary step fails rather than displaying a clean result. An empty
findings array is shown as **No checks were reported**, not as a security pass.
Reports exceeding GitHub's job-summary size limit fail explicitly and direct
readers to the full artifact.

To test the formatter locally (Node.js >= 18, no packages to install):

```sh
node --test tests/render-iac-report.test.mjs
```

### Reuse the scan action in another repository

The package in [.github/actions/forticnapp-scan](.github/actions/forticnapp-scan)
owns credential validation, scanning, report verification, and summary rendering.
The renderer is bundled with the action and resolved using `github.action_path`,
so it does not depend on scripts in the caller's repository.

After adding the same three secrets to another repository, call it from a job:

```yaml
jobs:
  cnapp-scan:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803 # v6
        with:
          persist-credentials: false
      - uses: airo-swaraj/iac-scan-cnapp/.github/actions/forticnapp-scan@main
        env:
          LW_ACCOUNT: ${{ secrets.LW_ACCOUNT }}
          LW_API_KEY: ${{ secrets.LW_API_KEY }}
          LW_API_SECRET: ${{ secrets.LW_API_SECRET }}
        with:
          sources: .
```

Pin `@main` to a reviewed commit SHA for reproducible use. The caller must check
out its source first and use a Linux runner with Docker, Node.js >= 18, and `jq`;
`ubuntu-latest` provides these. Use trusted push/manual triggers and do not pass
secrets to untrusted pull request code.

Because this action repository is private, allow eligible caller repositories
under **Settings > Actions > General > Access**, subject to GitHub's sharing
and organization policies. Alternatively, copy the entire
`.github/actions/forticnapp-scan` directory into another repository and call
`uses: ./.github/actions/forticnapp-scan`. Copy both the action metadata and
renderer, not just the YAML file.

### Later: add deployment as the final stage

Deployment is deliberately not included yet. Before adding it after CI, configure:

- GitHub-to-AWS OIDC authentication with an IAM role restricted to this repository
  and the intended deployment branch/environment.
- A persistent remote Terraform state backend with locking, so separate workflow
  runs manage the same resources.
- A reviewed AWS plan followed by an explicitly approved apply stage, using a
  protected GitHub environment where supported.

Do not add long-lived AWS access keys or Terraform state files to this repository.

## References

- [EKS subnet requirements](https://docs.aws.amazon.com/eks/latest/userguide/network-reqs.html)
- [EKS supported versions](https://docs.aws.amazon.com/eks/latest/userguide/kubernetes-versions.html)
- [EKS pricing](https://aws.amazon.com/eks/pricing/)
- [FortiCNAPP GitHub integration](https://docs.fortinet.com/document/forticnapp/latest/administration-guide/825096/github)
- [FortiCNAPP Code Security action](https://github.com/lacework/code-security-action)
