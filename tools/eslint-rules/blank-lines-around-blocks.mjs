const BLANK_LINE_PATTERN = /\n[ \t]*\r?\n/;

function hasMultiLineBraces(sourceCode, statement) {
  const openBraceLines = [];

  for (const token of sourceCode.getTokens(statement)) {
    if (token.type !== 'Punctuator') continue;

    if (token.value === '{') {
      openBraceLines.push(token.loc.start.line);
    } else if (token.value === '}' && openBraceLines.pop() !== token.loc.start.line) {
      return true;
    }
  }

  return false;
}

function isMultiLineBlock(sourceCode, statement) {
  return statement.type !== 'ImportDeclaration' && hasMultiLineBraces(sourceCode, statement);
}

function isSingleLine(statement) {
  return statement.loc.start.line === statement.loc.end.line;
}

export default {
  meta: {
    type: 'layout',
    fixable: 'whitespace',
    docs: {
      description: 'Separate a statement whose braces span several lines from an adjacent single-line statement with an empty line',
    },
    messages: {
      missingBlankLine: 'Expected an empty line between a multi-line block and a single-line statement.',
    },
    schema: [],
  },

  create(context) {
    function checkStatements(statements) {
      for (let i = 1; i < statements.length; i++) {
        const previousStatement = statements[i - 1];
        const currentStatement = statements[i];
        const isPreviousBlock = isMultiLineBlock(context.sourceCode, previousStatement);
        const isCurrentBlock = isMultiLineBlock(context.sourceCode, currentStatement);
        const needsBlankLine = (isPreviousBlock && isSingleLine(currentStatement)) || (isCurrentBlock && isSingleLine(previousStatement));
        const textBetween = context.sourceCode.text.slice(previousStatement.range[1], currentStatement.range[0]);

        if (needsBlankLine && !BLANK_LINE_PATTERN.test(textBetween)) {
          const lineEnd = context.sourceCode.text.indexOf('\n', previousStatement.range[1]) + 1;

          context.report({
            node: currentStatement,
            messageId: 'missingBlankLine',
            fix: (fixer) => fixer.insertTextAfterRange([lineEnd, lineEnd], '\n'),
          });
        }
      }
    }

    return {
      Program: (node) => checkStatements(node.body),
      BlockStatement: (node) => checkStatements(node.body),
      StaticBlock: (node) => checkStatements(node.body),
      SwitchCase: (node) => checkStatements(node.consequent),
      TSModuleBlock: (node) => checkStatements(node.body),
    };
  },
};
