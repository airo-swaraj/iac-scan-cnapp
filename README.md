# AWS EKS learning lab with FortiCNAPP scanning

This repository helps you learn two things:

1. Use **Terraform** to create a small Kubernetes environment on AWS.
2. Use **GitHub Actions and FortiCNAPP** to check the Terraform code before deployment and display IaC findings directly in GitHub.

**IaC** means infrastructure as code: instead of creating networks and clusters manually in the AWS console, you describe them in Terraform files. **Amazon EKS** is AWS's managed Kubernetes service. FortiCNAPP scans the configuration for security issues; it does not deploy the infrastructure.

This is a disposable learning lab, **not a production-ready configuration**.

## What works today?

| Capability | Current status |
| --- | --- |
| Create AWS infrastructure from your VS Code terminal | Supported: configure AWS credentials, review a Terraform plan, then apply it yourself |
| Validate Terraform automatically in GitHub Actions | Enabled |
| Scan with FortiCNAPP after validation | Enabled on `main` pushes and manual runs from `main` |
| Read failed IaC findings without FortiCNAPP console access | Enabled in the GitHub Actions run summary |
| Reuse the scanner in another repository | Supported through a composite GitHub Action |
| Deploy AWS infrastructure from GitHub Actions | **Not implemented or enabled yet**; the required setup is explained below |
| Deploy an IoT application or AWS IoT Core | Not included; this creates infrastructure only |

**Pushing code, running CI, or adding AWS secrets to GitHub does not deploy this lab.** The current workflow has no real AWS plan or apply step.

## Contents

- [Infrastructure and costs](#infrastructure-and-costs)
- [Files and folders](#files-and-folders)
- [Prerequisites and credentials](#prerequisites-and-credentials)
- [Deploy from VS Code using AWS access keys](#deploy-from-vs-code-using-aws-access-keys)
- [Connect to Kubernetes and try a container](#connect-to-kubernetes-and-try-a-container)
- [GitHub Actions: validation and scanning](#github-actions-validation-and-scanning)
- [Read the security report in GitHub](#read-the-security-report-in-github)
- [Reuse the FortiCNAPP scan action](#reuse-the-forticnapp-scan-action)
- [Deploy using GitHub Actions: future setup](#deploy-using-github-actions-future-setup)
- [Destroy the lab](#destroy-the-lab)
- [Troubleshooting](#troubleshooting)
- [References](#references)

## Infrastructure and costs

### Resources created

The AWS region is fixed to **`ap-south-1` (Mumbai)** in [main.tf](main.tf).

| Resource | Configuration | Why it exists |
| --- | --- | --- |
| VPC | `10.0.0.0/24` | Dedicated network for the lab |
| Public subnet 1 | `10.0.0.0/25` | One availability zone |
| Public subnet 2 | `10.0.0.128/25` | A different availability zone |
| Internet gateway and route table | Outbound internet route for both subnets | Lets the worker reach AWS services and download images without a NAT gateway |
| EKS cluster | Default name `iac-scan-cnapp`; Kubernetes `1.37` | AWS-managed Kubernetes control plane |
| Managed node group | One on-demand `t3.small`, 2 vCPU and 2 GiB RAM | Runs Kubernetes system pods and your small workloads |
| Worker root disk | 20 GiB | Operating system and container storage; not application-level persistent storage |
| IAM roles and policy attachments | Cluster role and worker role | Let EKS and the worker use required AWS services |

Availability zones are selected automatically from the region. EKS requires subnets in **at least two different availability zones**, even with one worker. This configuration still requests **only one worker total**, not one per subnet. The second subnet does not itself add another EC2 charge.

```text
AWS: ap-south-1
|
+-- VPC: 10.0.0.0/24
|   +-- Public subnet A: 10.0.0.0/25
|   +-- Public subnet B: 10.0.0.128/25
|   +-- One managed worker across the selected subnets
|   +-- Internet gateway; no NAT gateway
|
+-- AWS-managed EKS control plane
    +-- Connected to both subnets
    +-- Worker uses the private Kubernetes API endpoint
    +-- Authorized users can reach the public API endpoint
```

### Important learning-only tradeoffs

- T he Kubernetes API allows connections from **any IPv4 address (`0.0.0.0/0`)**. AWS IAM authentication and cluster permissions are still required; anonymous access is not granted. Restrict the endpoint for non-disposable use.
- The worker receives a public IPv4 address for outbound access. This configuration does not open internet ingress for SSH, HTTP, MQTT, or NodePort services.
- `t3.small` is a small practical starting point, not a guarantee that every application will fit. System pods consume some capacity. The node type must be compatible with the configured x86_64 AMI.
- One worker means no worker high availability. Node updates/replacement can interrupt workloads and may temporarily add another instance.
- CNI permissions are attached to the worker role for simplicity, rather than a dedicated workload identity.
- No NAT gateway, load balancer, EBS CSI driver, application persistent volumes, or application ingress is installed.
- AWS IoT Core, device certificates, MQTT broker configuration, and IoT application code are not included.

### Cost warning

**This is not a free lab.** Standard-support EKS control-plane pricing is **USD 0.10/hour**, approximately **USD 73/month at 730 hours**, before the worker, EBS storage, public IPv4, data transfer, taxes, and application-created resources. T3 surplus CPU credits and cross-zone traffic can also incur charges.

Check [EKS pricing](https://aws.amazon.com/eks/pricing/) and the [AWS Pricing Calculator](https://calculator.aws/) before applying. GitHub-hosted runner minutes and FortiCNAPP licensing/usage are separate from AWS infrastructure costs.

The control plane cannot be made smaller or paused. Scaling workers to zero does not stop the EKS charge. This configuration uses the `STANDARD` support policy rather than opting into more expensive extended support; AWS can upgrade the cluster at the end of standard support. Recheck supported versions before deployment.

**Destroy the lab when you finish learning. Deleting the project directory does not delete AWS resources.**

## Files and folders

```text
.
|-- main.tf
|-- variables.tf
|-- outputs.tf
|-- terraform.tfvars.example
|-- .terraform.lock.hcl
|-- .gitignore
|-- README.md
|-- .github/
|   |-- workflows/
|   |   `-- terraform-ci.yml
|   `-- actions/
|       `-- forticnapp-scan/
|           |-- action.yml
|           `-- render-iac-report.mjs
`-- tests/
    |-- lab.tftest.hcl
    `-- render-iac-report.test.mjs
```

| File/folder | Purpose | When you use or edit it |
| --- | --- | --- |
| [main.tf](main.tf) | Provider configuration and AWS infrastructure resources | To change networking, the region, EKS, IAM, or worker settings |
| [variables.tf](variables.tf) | Input definitions, defaults, and validation | To understand supported inputs; prefer local overrides for your own values |
| [outputs.tf](outputs.tf) | Cluster name, VPC ID, subnet IDs, and a kubeconfig command | Read with `terraform output` after deployment |
| [terraform.tfvars.example](terraform.tfvars.example) | Optional configuration example | Copy to `terraform.tfvars` if you want to override defaults |
| [.terraform.lock.hcl](.terraform.lock.hcl) | Selected AWS provider version and verified checksums | Commit this file; refresh it when intentionally updating providers |
| [.gitignore](.gitignore) | Excludes state, plans, downloaded providers, local variables, and generated credential-download filenames | Check this before committing local files |
| [.github/workflows/terraform-ci.yml](.github/workflows/terraform-ci.yml) | Pipeline triggers, Terraform validation, tests, and the scan-action call | To change when CI runs or add a future deployment stage |
| [.github/actions/forticnapp-scan/action.yml](.github/actions/forticnapp-scan/action.yml) | Reusable composite action: credentials check, scan, report verification, and summary publishing | To change the reusable scan process |
| [.github/actions/forticnapp-scan/render-iac-report.mjs](.github/actions/forticnapp-scan/render-iac-report.mjs) | Converts scanner JSON into a readable failed-findings Markdown report | To change report formatting/filtering |
| [tests/lab.tftest.hcl](tests/lab.tftest.hcl) | Mocked AWS tests for the Terraform configuration | Run with `terraform test`; no AWS resources are created |
| [tests/render-iac-report.test.mjs](tests/render-iac-report.test.mjs) | Tests failed-only counts, links, escaping, error handling, and portable renderer execution | Run with Node.js's built-in test runner |

### Local/generated files that must not be committed

| File/folder | Meaning |
| --- | --- |
| `.terraform/` | Providers and Terraform working data downloaded by `terraform init` |
| `terraform.tfstate` and backups | Terraform's record of resources it manages; may contain sensitive data |
| `lab.tfplan` or other `*.tfplan` | Saved deployment plans; can contain sensitive configuration |
| `terraform.tfvars` and `*.auto.tfvars` | Local overrides excluded from this repository |
| FortiCNAPP credential JSON | API credentials, not scan input; keep private and outside version control |

**The provider lock file is not the state file.** Commit the lock file; do not commit state. Keep local state until you destroy the lab or migrate it to a remote backend.

The ignore pattern for downloaded FortiCNAPP credentials covers root-level JSON filenames beginning with a digit and containing an underscore. It does **not** protect arbitrary credential filenames or plain-text notes. Do not store access keys in project files, even in a private repository.

## Prerequisites and credentials

### Tools

| Tool | Used for |
| --- | --- |
| Git and repository access | Clone and push this private repository |
| VS Code | Edit files and use its integrated terminal |
| Terraform >= 1.7 | Local infrastructure management; CI currently pins `1.15.5` |
| Recent AWS CLI v2 | Authenticate to AWS, check the account, and configure Kubernetes access |
| Compatible `kubectl` | Connect to the deployed Kubernetes cluster |
| Node.js >= 18 | Local report-renderer tests; no npm packages are required |

Examples below use a **Bash/Zsh terminal**, such as the VS Code terminal on macOS/Linux. Adapt shell environment-variable commands if using PowerShell.

### Three independent kinds of credentials

| Credential | Purpose | Where it belongs |
| --- | --- | --- |
| GitHub authentication | Clone/push code and access Actions | Your local Git credential manager or SSH setup |
| AWS IAM credentials | Create/read/delete AWS resources | Your local AWS CLI profile; future CI deployment should use OIDC |
| FortiCNAPP API credentials | Authenticate the source-code scanner | GitHub Actions repository secrets |

GitHub/Copilot sign-in does not automatically authenticate AWS or FortiCNAPP. An AWS access key is not a FortiCNAPP API key.

### AWS permissions

Use an authorized **non-root** IAM identity in the intended account. It needs permission to manage EKS clusters/node groups, EC2/VPC networking, and the IAM roles/policy attachments used by this configuration, including passing those roles to AWS services. Creating AWS service-linked roles may also require permission if they do not already exist.

Authentication alone does not grant these permissions. Account service quotas, organization SCPs, permission boundaries, and explicit denies may still prevent deployment. Have your administrator grant appropriate permissions; do not solve an access error by using root credentials.

## Deploy from VS Code using AWS access keys

### 1. Open the repository

If you have not cloned it:

```sh
git clone https://github.com/airo-swaraj/iac-scan-cnapp.git
cd iac-scan-cnapp
code .
```

If `code` is not available, open VS Code and select **File > Open Folder**. If the project is already open, do not clone it again.

Open **Terminal > New Terminal** and run the remaining commands from the directory containing [main.tf](main.tf).

### 2. Create and configure an AWS CLI profile

In the AWS console, open **IAM > Users > your authorized IAM user > Security credentials > Access keys > Create access key**. Follow your organization's policy and select the CLI use case if prompted.

Save the access key ID and secret securely. **Never use root access keys, commit keys, paste them into Terraform files, or share them in chat.** Rotate/delete the key when it is no longer needed. For regular/team use, prefer temporary credentials or IAM Identity Center over long-lived IAM user keys.

In the VS Code terminal:

```sh
aws configure --profile iac-lab
```

Enter the values interactively:

```text
AWS Access Key ID:     your IAM user's access key ID
AWS Secret Access Key: your IAM user's secret access key
Default region name:  ap-south-1
Default output format: json
```

These are AWS CLI settings in your home directory, not repository files. Protect the local credentials file. The examples above show descriptions, not literal credential values.

Select the profile for the current terminal:

```sh
export AWS_PROFILE=iac-lab
aws sts get-caller-identity
```

**Check the returned account ID and ARN before proceeding.** Stop if they identify the wrong account. Terraform uses the same AWS credential chain; no access-key fields need to be added to the provider.

Use this profile again in every new terminal where you run Terraform, AWS CLI, or `kubectl`. Existing `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` environment variables can override profile credentials, so always verify the actual identity.

If your organization uses IAM Identity Center instead, authenticate with:

```sh
aws configure sso --profile iac-lab
aws sso login --profile iac-lab
export AWS_PROFILE=iac-lab
aws sts get-caller-identity
```

Use your administrator's SSO details. Temporary session credentials also require a valid session token; do not treat them as a permanent two-field access key.

### 3. Choose the cluster settings

Defaults in [variables.tf](variables.tf):

| Input | Default | Notes |
| --- | --- | --- |
| `cluster_name` | `iac-scan-cnapp` | Also used to name/tag related resources |
| `kubernetes_version` | `1.37` | Verify availability and standard support before applying |
| `node_instance_type` | `t3.small` | Use a compatible x86_64 type; more memory may be needed for your app |

To customize, copy the example **only if you do not already have a local variables file**:

```sh
cp terraform.tfvars.example terraform.tfvars
```

Uncomment/edit the desired values, for example:

```hcl
cluster_name       = "iac-scan-cnapp"
kubernetes_version = "1.37"
node_instance_type = "t3.small"
```

Do not add credentials. No public-IP setting is needed. The old `admin_cidr` input is no longer supported.

Check region-specific EKS versions:

```sh
aws eks describe-cluster-versions --region ap-south-1 \
  --query "clusterVersions[?status=='STANDARD_SUPPORT'].clusterVersion" \
  --output table
```

Choose a supported version and update your local override if necessary.

### 4. Initialize, check, and review the plan

```sh
terraform init
terraform fmt -check -recursive
terraform validate
terraform test
node --test tests/render-iac-report.test.mjs
terraform plan -out=lab.tfplan
```

What these commands do:

| Command | Effect |
| --- | --- |
| `init` | Downloads providers and prepares Terraform; does not create the lab |
| `fmt -check` | Checks formatting without changing files |
| `validate` | Checks configuration validity |
| `test` | Runs this repository's mocked AWS tests, not a real deployment |
| `node --test ...` | Checks the report formatter without FortiCNAPP credentials |
| `plan` | Contacts AWS and saves proposed changes; does not create the lab |

Review the plan, target account, region, resource names, and cost implications. If you change the configuration after saving a plan, generate a **new plan**; applying an old plan does not pick up your new edits.

### 5. Apply the reviewed plan

```sh
terraform apply lab.tfplan
terraform output
```

**Applying creates billable AWS resources.** Applying a saved plan executes that plan without a second interactive approval prompt. Cluster/node creation commonly takes around 15-25 minutes but may take longer.

By default, Terraform stores state locally. Keep the state and the same AWS profile so you can manage or destroy these resources later. Do not run a separate deployment from CI with empty state against an already deployed lab.

## Connect to Kubernetes and try a container

The IAM identity that creates this cluster is initially granted Kubernetes administrator access. Use that same identity for the following commands:

```sh
export AWS_PROFILE=iac-lab
aws eks update-kubeconfig --region ap-south-1 --name iac-scan-cnapp
kubectl get nodes
kubectl get pods -A
```

If you changed the cluster name, use it above or display the correct command with:

```sh
terraform output -raw configure_kubectl
```

Run the displayed command yourself. `update-kubeconfig` configures access; it does not deploy an application.

EKS bootstraps the VPC CNI, kube-proxy, and CoreDNS system components. Try a small container without paying for a load balancer:

```sh
kubectl create deployment hello --image=nginx:stable-alpine
kubectl set resources deployment hello \
  --requests=cpu=50m,memory=32Mi --limits=cpu=100m,memory=64Mi
kubectl rollout status deployment/hello --timeout=180s
kubectl port-forward deployment/hello 8080:80
```

Open `http://localhost:8080`. Press Ctrl-C to stop forwarding; the deployment remains until you delete it.

This is a connectivity smoke test, not an IoT application. You can later deploy your IoT container or MQTT broker with Kubernetes manifests. Public endpoints, TLS, device authentication, and persistent storage require additional design/configuration.

## GitHub Actions: validation and scanning

### Pipeline flow

[terraform-ci.yml](.github/workflows/terraform-ci.yml) is the pipeline entry point:

```text
Push to main / PR targeting main / manual run
                     |
                     v
             Terraform validation
             + mocked AWS tests
             + report-renderer tests
                     |
           successful validation
                     |
       main push or manual main run only
                     v
          FortiCNAPP composite action
          + credential checks
          + source-code scan
          + report verification
          + failed-only GitHub summary
                     |
                     v
           STOP: no AWS deployment
```

| Trigger | Validation/tests | FortiCNAPP scan | AWS deployment |
| --- | --- | --- | --- |
| Push to `main` | Yes | Yes, after validation passes | No |
| Pull request targeting `main` | Yes | No | No |
| Manual run selecting `main` | Yes | Yes, after validation passes | No |
| Manual run selecting another branch | Yes | No | No |

Pull requests remain credential-free. PR-diff scanning and PR comments are not configured. New runs cancel older runs for the same workflow/ref.

Validation uses Terraform `1.15.5` with the committed provider lock file and no state backend. It does not need AWS or FortiCNAPP credentials. When intentionally updating providers, refresh checksums for both Linux CI and Apple Silicon Macs, then commit the lock file:

```sh
terraform providers lock -platform=linux_amd64 -platform=darwin_arm64
```

### Configure the FortiCNAPP secrets

You need FortiCNAPP Code Security entitlement and an authorized API key. In the FortiCNAPP console, open **Settings > API keys**, select/create a key, and download its credential JSON. Keep the file private and out of Git.

In GitHub, open **Settings > Secrets and variables > Actions > Secrets > New repository secret**:

<https://github.com/airo-swaraj/iac-scan-cnapp/settings/secrets/actions>

| Repository secret | Value from the FortiCNAPP credential JSON |
| --- | --- |
| `LW_ACCOUNT` | `account`: your FortiCNAPP account/organization domain; **not your AWS account ID** |
| `LW_API_KEY` | `keyId`: the API key identifier |
| `LW_API_SECRET` | `secret`: the API secret |

Use the account domain, such as `your-account.lacework.net`, without `https://` or a URL path. No `LW_SUBACCOUNT` is used by this action. Add these as **secrets**, not plain Actions variables.

The secrets become environment variables only for the scan-action step. They are not AWS deployment credentials. Missing values fail explicitly; authentication or entitlement errors must be investigated in the logs.

### Trigger the pipeline

Commit and push your intended changes:

```sh
git status
git add README.md
git commit -m "Update documentation"
git push origin main
```

The example stages only the README; stage your actual intended source files as appropriate. Do not blindly add credential files or state.

Alternatively, open **Actions > Terraform CI > Run workflow**, select `main`, and start the run.

## Read the security report in GitHub

Open **Actions > Terraform CI > select a completed run > Summary**. The report contains:

| Section | Contents |
| --- | --- |
| Scan context | Repository, scanned commit, branch, and completion time |
| Overview | Number of active failed findings |
| Severity breakdown | Only severities with at least one failed, unsuppressed finding |
| Failed-check table | Severity, check title, policy ID, resource, source-file/line link, and description |

**Passed and suppressed checks are not displayed or included in severity totals.** A passed Critical check does not create a Critical severity row. Failed findings are sorted by severity, with links to the scanned commit rather than whatever happens to be on the latest branch.

Developers need access to the private GitHub repository, but not the FortiCNAPP console.

The vendor action also publishes findings to FortiCNAPP and uploads a **`results-push`** artifact in GitHub. Download it from the workflow run's **Artifacts** section for the raw reports, including the IaC JSON. The custom summary covers IaC findings; it is not a formatted report for every other Code Security scan type.

Important interpretation:

- A green workflow means the configured checks/reporting steps completed, **not that the infrastructure is secure**. This repository does not enforce a severity-based deployment gate.
- Expected learning-only choices, such as the public EKS API, may generate findings. The summary does not fix them.
- An empty report is labeled **No checks were reported**, not as a security pass.
- Missing/malformed reports cause explicit errors and a **Report unavailable** summary where publishing is possible.
- Oversized summaries fail explicitly and direct readers to the full artifact.
- Only selected finding fields are rendered, not scanner environment metadata or credential files.

## Reuse the FortiCNAPP scan action

The [composite action](.github/actions/forticnapp-scan/action.yml) owns the complete scan/report process. Its [renderer](.github/actions/forticnapp-scan/render-iac-report.mjs) is bundled alongside it and resolved using `github.action_path`, so the calling repository does not need its own copy of the script.

For another repository, add the same three FortiCNAPP secrets and use a workflow like:

```yaml
name: FortiCNAPP scan

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  cnapp-scan:
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803 # v6
        with:
          persist-credentials: false
      - uses: airo-swaraj/iac-scan-cnapp/.github/actions/forticnapp-scan@2d76f95b8726de2b913f2d106aedf07fa4f772cc
        env:
          LW_ACCOUNT: ${{ secrets.LW_ACCOUNT }}
          LW_API_KEY: ${{ secrets.LW_API_KEY }}
          LW_API_SECRET: ${{ secrets.LW_API_SECRET }}
        with:
          sources: .
```

The example pins a reviewed version of the action. Update the SHA deliberately when adopting later changes.

The caller must check out its source first. Use a Linux runner with Docker, Node.js >= 18, and `jq`; `ubuntu-latest` supplies these. Do not expose scanner secrets to untrusted pull request code.

Because this repository is private, allow eligible caller repositories under **Settings > Actions > General > Access**, subject to GitHub's sharing/organization policies.

For a fully local copy, copy the **entire** [.github/actions/forticnapp-scan](.github/actions/forticnapp-scan) directory, including both files, and replace the remote `uses:` entry with:

```yaml
uses: ./.github/actions/forticnapp-scan
```

## Deploy using GitHub Actions: future setup

**AWS deployment is intentionally not enabled in the current workflow.** Clicking **Run workflow** today only validates and scans. This section is the implementation checklist for adding a final deployment stage later, not a claim that the stage already exists.

### 1. Set up persistent remote Terraform state

GitHub-hosted runners are temporary. Local state left on a runner is not a reliable record for the next run. Before CI deployment:

1. Create a dedicated S3 state bucket outside this lab's Terraform stack.
2. Enable bucket versioning, encryption, blocked public access, and restricted IAM access.
3. Configure an S3 backend with a stable key shared by local Terraform and CI.
4. Enable state locking. The pinned Terraform `1.15.5` supports S3 lock files; that locking mode requires Terraform >= 1.10.

For example, a **future** `backend.tf` would contain:

```hcl
terraform {
  backend "s3" {
    bucket       = "REPLACE-WITH-YOUR-EXISTING-STATE-BUCKET"
    key          = "iac-scan-cnapp/terraform.tfstate"
    region       = "ap-south-1"
    encrypt      = true
    use_lockfile = true
  }
}
```

This backend file and bucket are **not included or created by the current repository**. Replace the placeholder before using the example. Do not put credentials in the backend.

If you already deployed locally, use the correct AWS profile and migrate the existing state with `terraform init -migrate-state` after configuring the backend. Back up the state securely first and review Terraform's migration prompt. For a new, undeployed lab, initialize the configured backend normally.

**Do not create a second empty state or run competing local/CI applies against the same infrastructure.** Terraform must manage the same existing resources through the same intended state.

### 2. Configure GitHub-to-AWS authentication

Prefer **OIDC**, which gives workflow jobs temporary AWS credentials, over uploading long-lived access keys:

1. Configure the GitHub OIDC identity provider in the target AWS account with audience `sts.amazonaws.com`.
2. Create a dedicated deployment IAM role with the permissions needed by this lab and its state backend.
3. Restrict its trust to the intended repository, deployment branch/environment, and GitHub OIDC audience; do not trust arbitrary repositories.
4. Permit the role to read/write the intended state object, list the required bucket prefix, and manage its lock file. Grant KMS permissions too if using a customer-managed KMS key.
5. Record the deployment role ARN for the future workflow. The ARN identifies a role; it is not an access-key secret.

The future job needs `id-token: write` and `contents: read`, plus an approved AWS credential-configuration action that assumes this role. The current workflow deliberately has no OIDC permission or AWS credential setup.

If your organization explicitly requires access keys for CI instead, keep them only in GitHub Actions secrets and use a dedicated least-privilege identity. Temporary credentials also need their session token. Merely adding those secrets does not make the current pipeline deploy.

### 3. Add a protected, manual deployment workflow/stage

The future deployment flow should be:

```text
Manual deployment request for main
  -> validation and FortiCNAPP scan/report
  -> assume AWS role and initialize the shared remote backend
  -> create and retain a Terraform plan for the exact commit
  -> review the plan and explicitly approve deployment
  -> apply that same saved plan
```

Required safeguards:

- Keep deployment last; do not add automatic apply to every push.
- Create a GitHub environment, for example `aws-lab`, and restrict deployments to `main`. Enable required reviewers where your GitHub plan supports them.
- Put approval **between reviewing the plan and applying it**. Approval before a combined plan/apply job is not the same as reviewing the generated plan.
- Apply only the reviewed plan from the same commit, backend, and configuration. Transfer saved plans securely between jobs; plans can contain sensitive data.
- Use deployment concurrency controls as well as Terraform state locking.
- Decide explicitly whether unresolved IaC findings block deployment. The current scanner is reporting-only, so successful execution is not a severity gate.

That future workflow will run `terraform init`, `terraform plan -out=...`, and `terraform apply ...` with AWS authentication. Those real-AWS steps are **not currently present** in [terraform-ci.yml](.github/workflows/terraform-ci.yml).

### 4. Connect after a future CI deployment

The AWS identity that creates this EKS cluster receives the initial cluster-admin access. If CI creates it, that identity is the deployment role, not automatically your local IAM user.

Before local `kubectl` access, arrange an EKS access entry/policy for your intended user/role, or an approved way to assume the authorized role. Then configure kubeconfig for the resulting cluster. AWS resource permissions and Kubernetes access permissions are related but not interchangeable.

## Destroy the lab

Use the same account, AWS profile, configuration, and Terraform state/backend used for deployment.

First delete application-created `LoadBalancer` Services, Ingresses, and persistent volume claims **while the cluster still exists**, and wait for their cloud resources to be cleaned up. Terraform does not automatically track resources created by Kubernetes controllers.

If you created the example workload:

```sh
export AWS_PROFILE=iac-lab
kubectl delete deployment hello
```

Skip that deletion if you never created it. Review and destroy Terraform-managed resources:

```sh
terraform plan -destroy
terraform destroy
```

Confirm the destruction prompt. Check the AWS console for leftover EBS volumes, load balancers, public IPv4 addresses, or other application resources.

Do not delete local state before destruction or remove a remote state bucket while it is still needed. If you later manage the lab through CI, use its agreed destruction process rather than an unrelated local state.

## Troubleshooting

| Problem | What to check |
| --- | --- |
| `Unable to locate credentials` | Select the correct AWS profile in this terminal and run `aws sts get-caller-identity` |
| Wrong AWS account shown | Stop; correct your profile/environment credentials before planning or applying |
| `AccessDenied` / `iam:PassRole` error | IAM permissions, SCPs, boundaries, and explicit denies; ask your administrator |
| EKS version unavailable | Check `describe-cluster-versions` in `ap-south-1` and update `kubernetes_version` |
| Resource name already exists | Verify account, cluster name, and state; do not blindly delete resources or use a new empty state |
| `kubectl` is unauthorized | Check the active IAM identity and its EKS access; kubeconfig alone does not grant permission |
| Pods remain Pending / worker runs out of memory | Inspect `kubectl describe pod` and node capacity; this is a very small worker |
| Scanner says credentials are missing | Add all three `LW_*` repository secrets, not plain variables |
| FortiCNAPP authentication fails | Check the account domain, API key/secret pair, permissions, and Code Security entitlement |
| Summary says `Report unavailable` | Inspect scan/report step logs; do not interpret the missing report as a clean scan |
| CI provider checksum failure after an update | Refresh Linux/macOS provider checksums and commit the updated lock file |
| Private composite action cannot be loaded elsewhere | Check repository sharing settings and the caller's Actions policy |
| Clicking Run workflow does not create AWS resources | Expected: AWS deployment has not been implemented |
| Deleted local files but AWS still charges | Files are not infrastructure; recover the correct state/access and clean up actual cloud resources |

## References

- [Terraform installation](https://developer.hashicorp.com/terraform/install)
- [AWS CLI installation](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
- [AWS CLI named profiles](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-profiles.html)
- [EKS subnet requirements](https://docs.aws.amazon.com/eks/latest/userguide/network-reqs.html)
- [EKS Kubernetes versions](https://docs.aws.amazon.com/eks/latest/userguide/kubernetes-versions.html)
- [EKS pricing](https://aws.amazon.com/eks/pricing/)
- [FortiCNAPP GitHub integration](https://docs.fortinet.com/document/forticnapp/latest/administration-guide/825096/github)
- [FortiCNAPP Code Security action](https://github.com/lacework/code-security-action)
- [GitHub OIDC with AWS](https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services)
- [Terraform S3 backend](https://developer.hashicorp.com/terraform/language/backend/s3)
