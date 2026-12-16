#!/usr/bin/env bash
#
# Deploy the poker server: update the stack, then upload the function's code.
#
#   server/poker/infra/deploy.sh
#
# Needs AWS credentials (GitHub Actions gets them from the role made by
# setup-github-oidc.sh). Optional: ALERT_EMAIL for the monthly cost alert.

set -euo pipefail

STACK_NAME="${STACK_NAME:-amd-apps-poker-server}"
REGION="${REGION:-us-east-1}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
TEMPLATE="$REPO_ROOT/server/poker/infra/template.yaml"

stack_status() {
  aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK_NAME" \
    --query "Stacks[0].StackStatus" --output text 2>/dev/null || echo NONE
}
# Why the last attempt failed, in plain view (CloudFormation's own message only says "failed").
show_failures() {
  echo "::group::What went wrong"
  aws cloudformation describe-stack-events --region "$REGION" --stack-name "$STACK_NAME" --max-items 40 \
    --query "StackEvents[?contains(ResourceStatus, 'FAILED')].[LogicalResourceId, ResourceStatus, ResourceStatusReason]" \
    --output text || true
  echo "::endgroup::"
}

# A stack whose first creation failed can't be updated, only deleted and made again.
case "$(stack_status)" in
  ROLLBACK_COMPLETE|ROLLBACK_FAILED|DELETE_FAILED)
    echo "==> The last attempt to create $STACK_NAME failed. Why:"
    show_failures
    echo "==> Deleting it to start again"
    aws cloudformation delete-stack --region "$REGION" --stack-name "$STACK_NAME"
    aws cloudformation wait stack-delete-complete --region "$REGION" --stack-name "$STACK_NAME"
    ;;
esac

echo "==> Deploying stack $STACK_NAME"
trap 'show_failures' ERR
aws cloudformation deploy \
  --region "$REGION" \
  --stack-name "$STACK_NAME" \
  --template-file "$TEMPLATE" \
  --capabilities CAPABILITY_NAMED_IAM \
  --tags app=amd-apps-poker \
  --parameter-overrides "AlertEmail=${ALERT_EMAIL:-}" \
  --no-fail-on-empty-changeset
trap - ERR

stack_output() {
  aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK_NAME" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
FUNCTION="$(stack_output FunctionName)"
URL="$(stack_output WebSocketUrl)"

# The function runs the same game code the web page does, laid out the same way,
# so its requires ("../../poker/engine.js") work unchanged. The AWS SDK comes with
# Lambda's Node runtime, so no node_modules go in.
echo "==> Packaging the function"
BUILD="$(mktemp -d)"
trap 'rm -rf "$BUILD"' EXIT
( cd "$REPO_ROOT" && zip -q -X "$BUILD/function.zip" \
    server/poker/handler.js server/poker/server.js server/poker/game.js server/poker/dynamo-store.js \
    poker/engine.js poker/ai.js poker/view.js shared/cards.js )

echo "==> Uploading the code to $FUNCTION"
aws lambda update-function-code --region "$REGION" --function-name "$FUNCTION" \
  --zip-file "fileb://$BUILD/function.zip" --query LastModified --output text
aws lambda wait function-updated-v2 --region "$REGION" --function-name "$FUNCTION"

echo
echo "The game server is at: $URL"
if ! grep -qF "$URL" "$REPO_ROOT/poker/online-config.js" 2>/dev/null; then
  echo "::warning::poker/online-config.js doesn't have this address yet. Put $URL in it so the game can find the server."
fi
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  echo "Poker server: \`$URL\`" >> "$GITHUB_STEP_SUMMARY"
fi
